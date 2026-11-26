import { Excalidraw } from "@excalidraw/excalidraw";
import { arrayToMap, CLASSES, FRAME_STYLE } from "@excalidraw/common";
import { pointFrom } from "@excalidraw/math";

import { exportScene } from "@excalidraw/excalidraw/scene/export";
import { API } from "@excalidraw/excalidraw/tests/helpers/api";
import { Pointer, UI } from "@excalidraw/excalidraw/tests/helpers/ui";
import { render } from "@excalidraw/excalidraw/tests/test-utils";

import type { LocalPoint } from "@excalidraw/math";

import {
  addElementsToFrame,
  getClippingFrames,
  getContainingFrames,
  getRootElements,
  isArrowEndInFrame,
} from "../src/frame";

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
