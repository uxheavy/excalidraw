import { vi } from "vitest";

import { Excalidraw } from "@excalidraw/excalidraw";
import { arrayToMap, CLASSES, FRAME_STYLE, KEYS } from "@excalidraw/common";
import { pointFrom } from "@excalidraw/math";

import * as clipboard from "@excalidraw/excalidraw/clipboard";
import { actionCopy } from "@excalidraw/excalidraw/actions/actionClipboard";
import { actionDeleteSelected } from "@excalidraw/excalidraw/actions/actionDeleteSelected";
import { actionDuplicateSelection } from "@excalidraw/excalidraw/actions/actionDuplicateSelection";
import {
  actionBringForward,
  actionBringToFront,
  actionSendBackward,
  actionSendToBack,
} from "@excalidraw/excalidraw/actions/actionZindex";
import { prepareElementsForExport } from "@excalidraw/excalidraw/data";
import { exportScene } from "@excalidraw/excalidraw/scene/export";
import { API } from "@excalidraw/excalidraw/tests/helpers/api";
import { Keyboard, Pointer, UI } from "@excalidraw/excalidraw/tests/helpers/ui";
import {
  act,
  GlobalTestState,
  mockBoundingClientRect,
  render,
  restoreOriginalGetBoundingClientRect,
  waitFor,
} from "@excalidraw/excalidraw/tests/test-utils";

import type { Action } from "@excalidraw/excalidraw/actions/types";
import type { LocalPoint } from "@excalidraw/math";

import { elementsOverlappingBBox } from "../src/bounds";
import { getHoveredElementForBinding } from "../src/collision";
import {
  addElementsToFrame,
  getClippingFrames,
  getContainingFrames,
  getRootElements,
  isArrowEndInFrame,
} from "../src/frame";
import { resolveElementRenderState } from "../src/renderElement";

import type {
  ExcalidrawArrowElement,
  ExcalidrawElement,
  ExcalidrawFrameLikeElement,
  NonDeleted,
} from "../src/types";

const { h } = window;
const mouse = new Pointer("mouse");

const createFrame = (
  id: string,
  [x, y, width, height]: [number, number, number, number],
  frameId: string | null = null,
) =>
  ({
    ...API.createElement({
      type: "frame",
      id,
      x,
      y,
      width,
      height,
      frameId,
    }),
    name: `title of ${id}`,
  } as NonDeleted<ExcalidrawFrameLikeElement>);

const createRectangle = (
  id: string,
  [x, y, width, height]: [number, number, number, number],
  frameId: string | null = null,
) =>
  API.createElement({
    type: "rectangle",
    id,
    x,
    y,
    width,
    height,
    frameId,
    backgroundColor: "#ffc9c9",
    fillStyle: "solid",
  });

const getElement = (id: string) =>
  h.elements.find((element) => element.id === id)!;

const getFrameIds = (...ids: string[]) =>
  ids.map((id) => getElement(id).frameId);

const getPositions = (...ids: string[]) =>
  ids.map((id) => [getElement(id).x, getElement(id).y]);

const createNestedScene = () => {
  const outer = createFrame("outer", [0, 0, 600, 600]);
  const middle = createFrame("middle", [100, 100, 400, 400], outer.id);
  const inner = createFrame("inner", [200, 200, 200, 200], middle.id);
  const leaf = createRectangle("leaf", [220, 220, 40, 40], inner.id);
  return { outer, middle, inner, leaf, all: [leaf, inner, middle, outer] };
};

const dragFrom = (from: [number, number], to: [number, number]) => {
  mouse.downAt(...from);
  mouse.moveTo((from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
  mouse.moveTo(...to);
  mouse.up();
};

const getIds = () => h.elements.map(({ id }) => id);

const getLiveIds = () =>
  h.elements.filter(({ isDeleted }) => !isDeleted).map(({ id }) => id);

const getDuplicateOf = (id: string) => {
  const original = getElement(id) as ExcalidrawFrameLikeElement;
  return h.elements.find(
    (element) =>
      element.id !== id &&
      element.type === original.type &&
      element.width === original.width &&
      !element.isDeleted,
  )!;
};

const expectDuplicatedSubtree = () => {
  const ids = ["leaf", "inner", "middle", "outer"];
  const copies = ids.map((id) => getDuplicateOf(id));

  expect(getLiveIds()).toHaveLength(8);
  expect(copies.map(({ frameId }) => frameId)).toEqual([
    copies[1].id,
    copies[2].id,
    copies[3].id,
    null,
  ]);
  expect(getFrameIds(...ids)).toEqual(["inner", "middle", "outer", null]);

  const order = getIds().filter((id) => copies.some((copy) => copy.id === id));
  expect(order).toEqual(copies.map(({ id }) => id));
};

const createSiblingScene = (order: string[]) => {
  const { outer, middle, inner, leaf } = createNestedScene();
  const elements: Record<string, ExcalidrawElement> = {
    outer,
    middle,
    inner,
    leaf,
    member: createRectangle("member", [20, 20, 40, 40], outer.id),
    below: createRectangle("below", [700, 0, 40, 40]),
    above: createRectangle("above", [700, 100, 40, 40]),
  };
  API.setElements(order.map((id) => elements[id]));
  return elements;
};

const createClippedScene = () => {
  const outer = createFrame("outer", [0, 0, 600, 600]);
  const middle = createFrame("middle", [100, 100, 150, 150], outer.id);
  const inner = createFrame("inner", [150, 120, 200, 100], middle.id);
  const hidden = createRectangle("hidden", [280, 130, 40, 40], inner.id);
  const partial = createRectangle("partial", [230, 175, 40, 40], inner.id);
  API.setElements([hidden, partial, inner, middle, outer]);
  return { outer, middle, inner, hidden, partial };
};

describe("nested frames", () => {
  beforeEach(async () => {
    await render(<Excalidraw />);
  });

  describe("membership", () => {
    it("should put a frame in a frame", () => {
      const outer = createFrame("outer", [0, 0, 600, 600]);
      const inner = createFrame("inner", [100, 100, 200, 200]);
      const member = createRectangle("member", [120, 120, 40, 40], inner.id);
      API.setElements([member, inner, outer]);

      addElementsToFrame(h.elements, [inner, member], outer);

      expect(getFrameIds("inner", "member")).toEqual([outer.id, inner.id]);
    });

    it("should not put a frame in itself or in a frame nested in it", () => {
      const { outer, middle, inner, all } = createNestedScene();
      API.setElements(all);

      addElementsToFrame(h.elements, [outer], outer);
      addElementsToFrame(h.elements, [outer], middle);
      addElementsToFrame(h.elements, [outer, middle], inner);

      expect(getFrameIds("outer", "middle", "inner")).toEqual([
        null,
        outer.id,
        middle.id,
      ]);
    });

    it("should list a frame chain innermost first, ending at a cycle", () => {
      const { leaf, all } = createNestedScene();

      expect(
        getContainingFrames(leaf, arrayToMap(all)).map(({ id }) => id),
      ).toEqual(["inner", "middle", "outer"]);

      const first = createFrame("first", [0, 0, 100, 100], "second");
      const second = createFrame("second", [0, 0, 100, 100], "first");

      expect(
        getContainingFrames(first, arrayToMap([first, second])).map(
          ({ id }) => id,
        ),
      ).toEqual(["second"]);
    });

    it("should treat only frames outside any frame as roots", () => {
      const { all } = createNestedScene();

      expect(getRootElements(all).map(({ id }) => id)).toEqual(["outer"]);
    });

    it("should keep a nested frame in a frame that is resized", () => {
      const { outer, middle, inner, all } = createNestedScene();
      API.setElements(all);
      API.setSelectedElements([outer]);

      dragFrom([600, 600], [700, 700]);

      expect(getElement("outer").width).toBe(700);
      expect(getFrameIds("middle", "inner", "leaf")).toEqual([
        outer.id,
        middle.id,
        inner.id,
      ]);
      expect(h.elements.map(({ id }) => id)).toEqual([
        "leaf",
        "inner",
        "middle",
        "outer",
      ]);
    });

    it("should count an arrow end bound in a nested frame as in the frame", () => {
      const { outer, middle, leaf, all } = createNestedScene();
      const arrow = API.createElement({
        type: "arrow",
        x: 800,
        y: 800,
        points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(100, 0)],
        frameId: outer.id,
      }) as ExcalidrawArrowElement;
      const boundArrow: ExcalidrawArrowElement = {
        ...arrow,
        startBinding: {
          elementId: leaf.id,
          fixedPoint: [0.5, 0.5],
          mode: "orbit",
        },
      };
      const elementsMap = arrayToMap([...all, boundArrow]);

      expect(isArrowEndInFrame(boundArrow, outer, elementsMap)).toBe(true);
      expect(isArrowEndInFrame(boundArrow, middle, elementsMap)).toBe(true);
      expect(isArrowEndInFrame(arrow, outer, elementsMap)).toBe(false);
    });
  });

  describe("dragging", () => {
    it("should move a frame's whole subtree", () => {
      const { outer, all } = createNestedScene();
      API.setElements(all);
      API.setSelectedElements([outer]);

      dragFrom([50, 550], [80, 590]);

      expect(getPositions("outer", "middle", "inner", "leaf")).toEqual([
        [30, 40],
        [130, 140],
        [230, 240],
        [250, 260],
      ]);
      expect(getFrameIds("outer", "middle", "inner", "leaf")).toEqual([
        null,
        "outer",
        "middle",
        "inner",
      ]);
    });

    it("should move a nested frame's subtree and leave it in its frame", () => {
      const { middle, all } = createNestedScene();
      API.setElements(all);
      API.setSelectedElements([middle]);

      dragFrom([120, 480], [140, 500]);

      expect(getPositions("outer", "middle", "inner", "leaf")).toEqual([
        [0, 0],
        [120, 120],
        [220, 220],
        [240, 240],
      ]);
      expect(getFrameIds("middle", "inner", "leaf")).toEqual([
        "outer",
        "middle",
        "inner",
      ]);
    });
  });

  describe("dropping", () => {
    const drop = (
      element: ExcalidrawElement,
      to: [number, number],
    ): ExcalidrawElement["frameId"] => {
      const from: [number, number] = [
        element.x + element.width / 2,
        element.y + element.height / 2,
      ];
      mouse.clickAt(...from);
      dragFrom(from, to);
      return getElement(element.id).frameId;
    };

    it("should add an element to the innermost frame under it", () => {
      const { all } = createNestedScene();
      const loose = createRectangle("loose", [700, 0, 40, 40]);
      API.setElements([...all, loose]);

      expect(drop(loose, [350, 350])).toBe("inner");
      expect(drop(getElement("loose"), [450, 450])).toBe("middle");
      expect(drop(getElement("loose"), [550, 550])).toBe("outer");
      expect(drop(getElement("loose"), [150, 450])).toBe("middle");
      expect(drop(getElement("loose"), [800, 300])).toBe(null);
    });

    it("should move a frame's element into a nested frame, over its member", () => {
      const outer = createFrame("outer", [0, 0, 600, 600]);
      const inner = createFrame("inner", [200, 200, 200, 200], outer.id);
      const member = createRectangle("member", [220, 220, 100, 100], inner.id);
      const moved = createRectangle("moved", [20, 20, 40, 40], outer.id);
      API.setElements([moved, inner, member, outer]);

      expect(drop(moved, [270, 270])).toBe(inner.id);
    });

    it("should not add an element where a nested frame is clipped away", () => {
      const outer = createFrame("outer", [0, 0, 300, 300]);
      const inner = createFrame("inner", [200, 100, 300, 100], outer.id);
      const loose = createRectangle("loose", [700, 0, 40, 40]);
      API.setElements([inner, outer, loose]);

      expect(drop(loose, [400, 150])).toBe(null);
    });

    it("should add a new element to the innermost frame under it", () => {
      const { all } = createNestedScene();
      API.setElements(all);

      UI.clickTool("rectangle");
      dragFrom([300, 300], [350, 350]);

      expect(h.elements).toHaveLength(5);
      expect(
        h.elements.find((element) => !all.some(({ id }) => id === element.id))
          ?.frameId,
      ).toBe("inner");
    });
  });

  describe("rendering", () => {
    const createOverflowingScene = () => {
      const outer = createFrame("outer", [0, 0, 300, 300]);
      const inner = createFrame("inner", [100, 100, 250, 150], outer.id);
      const leaf = createRectangle("leaf", [250, 120, 90, 60], inner.id);
      API.setElements([leaf, inner, outer]);
      return { outer, inner, leaf };
    };

    it("should clip to every frame of the chain", () => {
      const { inner, outer } = createOverflowingScene();

      expect(
        getClippingFrames(inner, arrayToMap(h.elements), h.state).map(
          ({ id }) => id,
        ),
      ).toEqual([inner.id, outer.id]);
    });

    it("should not clip past a nested frame being dragged", () => {
      const { inner } = createOverflowingScene();

      expect(
        getClippingFrames(inner, arrayToMap(h.elements), {
          ...h.state,
          selectedElementIds: { [inner.id]: true },
          selectedElementsAreBeingDragged: true,
          frameToHighlight: null,
        }).map(({ id }) => id),
      ).toEqual([inner.id]);
    });

    it("should clip a canvas export's elements to their frame chain", async () => {
      createOverflowingScene();

      const canvas = await exportScene({
        type: "canvas",
        data: { elements: h.app.scene.getNonDeletedElements() },
      });
      const events: {
        type: string;
        props: { path: { type: string; props: { x: number } }[] };
      }[] = (canvas.getContext("2d") as any).__getEvents();
      const clipWidths = events
        .filter((event) => event.type === "clip")
        .map(({ props }) =>
          Math.max(
            ...props.path
              .filter(({ type }) => type === "ellipse")
              .map((corner) => corner.props.x + FRAME_STYLE.radius),
          ),
        );

      expect(clipWidths).toEqual([250, 300, 300]);
    });

    it("should nest an SVG export's clip paths along the frame chain", async () => {
      const { outer, inner, leaf } = createOverflowingScene();

      const svg = await exportScene({
        type: "svg",
        data: { elements: h.app.scene.getNonDeletedElements() },
      });
      const wrapper = svg.querySelector(`[data-id="${leaf.id}"]`)!;

      expect(
        [wrapper, ...wrapper.querySelectorAll("[clip-path]")].map((node) =>
          node.getAttribute("clip-path"),
        ),
      ).toEqual([`url(#${outer.id})`, `url(#${inner.id})`]);
    });
  });

  describe("deleting", () => {
    it("should delete a frame's whole subtree along with it", () => {
      const { outer, all } = createNestedScene();
      API.setElements(all);
      API.setSelectedElements([outer]);

      act(() => {
        h.app.actionManager.executeAction(actionDeleteSelected, "api", {
          withFrameChildren: true,
        });
      });

      expect(getLiveIds()).toEqual([]);
    });

    it("should erase a frame's whole subtree along with it", () => {
      const { all } = createNestedScene();
      API.setElements(all);

      UI.clickTool("eraser");
      dragFrom([-20, 300], [20, 300]);

      expect(getLiveIds()).toEqual([]);
    });
  });

  describe("duplicating", () => {
    it("should duplicate a frame's whole subtree", () => {
      const { outer, all } = createNestedScene();
      API.setElements(all);
      API.setSelectedElements([outer]);

      act(() => {
        h.app.actionManager.executeAction(actionDuplicateSelection);
      });

      expectDuplicatedSubtree();
    });

    it("should alt-drag a frame's whole subtree", () => {
      const { outer, all } = createNestedScene();
      API.setElements(all);
      API.setSelectedElements([outer]);

      Keyboard.withModifierKeys({ alt: true }, () => {
        dragFrom([50, 550], [850, 550]);
      });

      expectDuplicatedSubtree();
      expect(
        h.elements
          .filter(({ x }) => x >= 800)
          .map(({ x }) => x)
          .sort(),
      ).toEqual([1000, 1020, 800, 900].sort());
    });

    it("should copy and paste a frame's whole subtree", async () => {
      const copyToClipboard = vi
        .spyOn(clipboard, "copyToClipboard")
        .mockResolvedValue(undefined);
      const { outer, all } = createNestedScene();
      API.setElements(all);
      API.setSelectedElements([outer]);

      await act(async () => {
        await h.app.actionManager.executeAction(actionCopy);
      });

      const json = clipboard.serializeAsClipboardJSON({
        elements: copyToClipboard.mock.calls[0][0],
        files: null,
      });
      copyToClipboard.mockRestore();
      expect(
        (JSON.parse(json).elements as ExcalidrawElement[]).map(
          ({ id, frameId }) => [id, frameId],
        ),
      ).toEqual([
        ["leaf", "inner"],
        ["inner", "middle"],
        ["middle", "outer"],
        ["outer", null],
      ]);

      Object.assign(document, {
        elementFromPoint: () => GlobalTestState.interactiveCanvas,
      });
      mouse.moveTo(2000, 2000);
      document.querySelector<HTMLElement>(".excalidraw-container")!.focus();
      act(() => {
        h.app.clipboard.pasteFromClipboard(
          clipboard.createPasteEvent({ types: { "text/plain": json } }),
        );
      });

      await waitFor(() => expect(getLiveIds()).toHaveLength(8));
      expectDuplicatedSubtree();
    });
  });

  describe("moving", () => {
    it("should nudge a frame's whole subtree", () => {
      const { outer, all } = createNestedScene();
      API.setElements(all);
      API.setSelectedElements([outer]);

      Keyboard.keyPress(
        KEYS.ARROW_RIGHT,
        document.querySelector<HTMLElement>(".excalidraw-container")!,
      );

      expect(getPositions("outer", "middle", "inner", "leaf")).toEqual([
        [1, 0],
        [101, 100],
        [201, 200],
        [221, 220],
      ]);
    });

    it("should move a frame's whole subtree from the stats panel", () => {
      mockBoundingClientRect();
      const { outer, all } = createNestedScene();
      API.setElements(all);
      API.setSelectedElements([outer]);
      API.setAppState({
        width: 1000,
        height: 1000,
        stats: { open: true, panels: 3 },
      });

      UI.updateInput(
        UI.queryStatsProperty("X")!.querySelector(
          ".drag-input",
        ) as HTMLInputElement,
        30,
      );

      expect(getPositions("outer", "middle", "inner", "leaf")).toEqual([
        [30, 0],
        [130, 100],
        [230, 200],
        [250, 220],
      ]);
      restoreOriginalGetBoundingClientRect();
    });
  });

  describe("layer order", () => {
    const reorder = (order: string[], selected: string, action: Action) => {
      const elements = createSiblingScene(order);
      API.setSelectedElements([
        elements[selected] as NonDeleted<ExcalidrawElement>,
      ]);
      act(() => {
        h.app.actionManager.executeAction(action);
      });
      return getIds();
    };

    it("should send a nested frame to the back with its subtree", () => {
      expect(
        reorder(
          ["member", "leaf", "inner", "middle", "outer"],
          "middle",
          actionSendToBack,
        ),
      ).toEqual(["leaf", "inner", "middle", "member", "outer"]);
    });

    it("should bring a nested frame to the front below its frame", () => {
      expect(
        reorder(
          ["leaf", "inner", "middle", "member", "outer"],
          "middle",
          actionBringToFront,
        ),
      ).toEqual(["member", "leaf", "inner", "middle", "outer"]);
    });

    it("should send a frame to the back with its whole subtree", () => {
      expect(
        reorder(
          ["below", "leaf", "inner", "middle", "outer"],
          "outer",
          actionSendToBack,
        ),
      ).toEqual(["leaf", "inner", "middle", "outer", "below"]);
    });

    it("should step an element over a nested frame's whole subtree", () => {
      expect(
        reorder(
          ["leaf", "inner", "middle", "member", "outer"],
          "member",
          actionSendBackward,
        ),
      ).toEqual(["member", "leaf", "inner", "middle", "outer"]);
    });

    it("should step a nested frame over a sibling with its subtree", () => {
      expect(
        reorder(
          ["leaf", "inner", "middle", "member", "outer"],
          "middle",
          actionBringForward,
        ),
      ).toEqual(["member", "leaf", "inner", "middle", "outer"]);
    });

    it("should step over a grouped nested frame's whole subtree", () => {
      const { outer, middle, inner, leaf } = createNestedScene();
      const grouped = <T extends ExcalidrawElement>(element: T) => ({
        ...element,
        groupIds: ["group"],
      });
      const member = createRectangle("member", [20, 20, 40, 40], outer.id);
      const other = createRectangle("other", [20, 80, 40, 40], outer.id);
      API.setElements([
        leaf,
        inner,
        grouped(middle),
        grouped(member),
        other,
        outer,
      ]);
      API.setSelectedElements([other]);

      act(() => {
        h.app.actionManager.executeAction(actionSendBackward);
      });

      expect(getIds()).toEqual([
        "other",
        "leaf",
        "inner",
        "middle",
        "member",
        "outer",
      ]);
    });

    it("should step an outside element over a frame's whole subtree", () => {
      expect(
        reorder(
          ["leaf", "inner", "middle", "outer", "above"],
          "above",
          actionSendBackward,
        ),
      ).toEqual(["above", "leaf", "inner", "middle", "outer"]);
      expect(
        reorder(
          ["below", "leaf", "inner", "middle", "outer"],
          "below",
          actionBringForward,
        ),
      ).toEqual(["leaf", "inner", "middle", "outer", "below"]);
    });
  });

  describe("single-frame export", () => {
    it("should include a frame's subframe members", () => {
      const { outer, all } = createNestedScene();

      const { exportedElements, exportingFrame } = prepareElementsForExport(
        all,
        { selectedElementIds: { [outer.id]: true } },
        true,
      );

      expect(exportingFrame?.id).toBe(outer.id);
      expect(exportedElements.map(({ id }) => id)).toEqual([
        "leaf",
        "inner",
        "middle",
        "outer",
      ]);
    });

    it("should leave out members of a subframe outside the exported frame", () => {
      const outer = createFrame("outer", [0, 0, 300, 300]);
      const inner = createFrame("inner", [500, 0, 200, 200], outer.id);
      const stray = createRectangle("stray", [200, 20, 40, 40], inner.id);

      const { exportedElements } = prepareElementsForExport(
        [stray, inner, outer],
        { selectedElementIds: { [outer.id]: true } },
        true,
      );

      expect(exportedElements.map(({ id }) => id)).toEqual(["outer"]);
    });

    it("should clip subframe members to the frames below the exported one", async () => {
      const { outer, middle, inner, hidden } = createClippedScene();
      const { exportedElements } = prepareElementsForExport(
        h.elements,
        { selectedElementIds: { [outer.id]: true } },
        true,
      );
      const data = { elements: exportedElements };

      const svg = await exportScene({
        type: "svg",
        data,
        config: { exportingFrame: outer },
      });
      const wrapper = svg.querySelector(`[data-id="${hidden.id}"]`)!;

      expect(
        [
          wrapper.parentElement!,
          wrapper,
          ...wrapper.querySelectorAll("[clip-path]"),
        ].map((node) => node.getAttribute("clip-path")),
      ).toEqual([
        `url(#${outer.id})`,
        `url(#${middle.id})`,
        `url(#${inner.id})`,
      ]);

      const canvas = await exportScene({
        type: "canvas",
        data,
        config: { exportingFrame: outer },
      });
      const clips = (canvas.getContext("2d") as any)
        .__getEvents()
        .filter((event: { type: string }) => event.type === "clip");
      expect(clips.length).toBeGreaterThan(1);
    });
  });

  describe("hit-testing and selection bounds", () => {
    it("should not hit an element an enclosing frame clips away", () => {
      const { hidden } = createClippedScene();

      expect(h.app.isClippedByFrameAt(300, 150, hidden)).toBe(true);

      mouse.clickAt(300, 150);

      expect(h.state.selectedElementIds[hidden.id]).toBeUndefined();
    });

    it("should not bind to an element an enclosing frame clips away", () => {
      createClippedScene();

      expect(
        getHoveredElementForBinding(
          pointFrom(300, 150),
          h.app.scene.getNonDeletedElements(),
          h.app.scene.getNonDeletedElementsMap(),
          h.state.zoom,
        )?.id,
      ).not.toBe("hidden");
    });

    it("should clip selection bounds to the frame chain", () => {
      createClippedScene();
      const select = (
        bounds: [number, number, number, number],
        type: "contain" | "overlap",
      ) =>
        elementsOverlappingBBox({
          elements: h.app.scene.getNonDeletedElements(),
          elementsMap: h.app.scene.getNonDeletedElementsMap(),
          bounds,
          type,
        }).map(({ id }) => id);

      expect(select([225, 165, 255, 225], "contain")).toEqual(["partial"]);
      expect(select([270, 120, 330, 180], "overlap")).not.toContain("hidden");

      API.setElements(
        h.elements.map((element) =>
          element.type === "rectangle"
            ? { ...element, groupIds: ["group"] }
            : element,
        ),
      );

      expect(select([225, 165, 255, 225], "contain")).toEqual(["partial"]);
    });
  });

  describe("opacity", () => {
    const createFadedScene = () => {
      const { outer, middle, inner, leaf } = createNestedScene();
      const elements = [
        leaf,
        inner,
        { ...middle, opacity: 50 },
        { ...outer, opacity: 40 },
      ];
      API.setElements(elements);
      return elements;
    };

    it("should reach a frame's grandchildren on canvas", () => {
      const [leaf] = createFadedScene();
      const renderState = (
        elementsPendingErasure: Set<string>,
        overrides?: Map<string, { opacity: number }>,
      ) =>
        resolveElementRenderState(
          leaf,
          h.app.scene.getNonDeletedElementsMap(),
          {
            elementsPendingErasure,
            pendingFlowchartNodes: null,
            elementRenderOverrides: overrides,
          },
        ).opacity;

      expect(renderState(new Set())).toBeCloseTo(0.2);
      expect(
        renderState(new Set(), new Map([["outer", { opacity: 10 }]])),
      ).toBeCloseTo(0.05);
      expect(renderState(new Set(["outer"]))).toBeLessThan(0.2);
    });

    it("should reach a frame's grandchildren in an SVG export", async () => {
      createFadedScene();

      const svg = await exportScene({
        type: "svg",
        data: { elements: h.app.scene.getNonDeletedElements() },
      });

      expect(
        svg
          .querySelector(
            '[data-id="leaf"] [stroke-opacity], [data-id="leaf"][stroke-opacity]',
          )
          ?.getAttribute("stroke-opacity"),
      ).toBe("0.2");
    });
  });

  describe("resizing", () => {
    it("should keep grouped child frames and their layer order", () => {
      const { outer, middle, inner, leaf } = createNestedScene();
      const member = createRectangle("member", [520, 20, 40, 40], outer.id);
      const grouped = (element: ExcalidrawElement) => ({
        ...element,
        groupIds: ["group"],
      });
      API.setElements([grouped(member), leaf, inner, grouped(middle), outer]);
      API.setSelectedElements([outer]);

      dragFrom([600, 600], [700, 700]);

      expect(getElement("outer").width).toBe(700);
      expect(getFrameIds("member", "middle", "inner", "leaf")).toEqual([
        "outer",
        "outer",
        "middle",
        "inner",
      ]);
      expect(getIds()).toEqual(["member", "leaf", "inner", "middle", "outer"]);
    });
  });

  describe("titles", () => {
    it("should draw a nested frame's title in the editor", () => {
      API.setAppState({ width: 1000, height: 1000 });
      API.setElements(createNestedScene().all);

      expect(
        Array.from(
          document.querySelectorAll(`.${CLASSES.FRAME_NAME}`),
          (node) => node.textContent,
        ).sort(),
      ).toEqual(["title of inner", "title of middle", "title of outer"]);
    });

    it("should export a nested frame's title unclipped", async () => {
      const { all } = createNestedScene();
      API.setElements(all);

      const svg = await exportScene({
        type: "svg",
        data: { elements: h.app.scene.getNonDeletedElements() },
      });
      const title = Array.from(svg.querySelectorAll("text")).find(
        (node) => node.textContent === "title of inner",
      );

      expect(title).toBeDefined();
      expect(title!.closest("[clip-path]")).toBe(null);
    });
  });
});
