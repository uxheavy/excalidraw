import React from "react";

import { CaptureUpdateAction } from "@excalidraw/element";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { render, unmountComponent } from "./test-utils";

const { h } = window;

const addRectangle = () => {
  const rect = API.createElement({ type: "rectangle" });
  API.updateScene({
    elements: [rect],
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
};

describe("externalHistory", () => {
  beforeEach(() => {
    unmountComponent();
  });

  it("records durable increments in the built-in history by default", async () => {
    await render(<Excalidraw />);
    addRectangle();
    expect(API.getUndoStack().length).toBe(1);
    expect(h.app.actionManager.actions.undo).toBeDefined();
    expect(h.app.actionManager.actions.redo).toBeDefined();
  });

  it("leaves history and the undo/redo actions to the host", async () => {
    const increments: unknown[] = [];
    await render(
      <Excalidraw
        externalHistory
        onIncrement={(increment) => increments.push(increment)}
      />,
    );
    addRectangle();
    expect(API.getUndoStack().length).toBe(0);
    expect(h.app.actionManager.actions.undo).toBeUndefined();
    expect(h.app.actionManager.actions.redo).toBeUndefined();
    expect(increments.length).toBeGreaterThan(0);
  });
});
