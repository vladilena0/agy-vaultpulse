import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  POLL_INTERVALS_MS,
  detectNewlyArrivedId,
  dispatchReducer,
  nextPollDelay,
} from "./dispatchMachine.ts";

describe("dispatchMachine", () => {
  it("clamps nextPollDelay to valid backoff bounds", () => {
    assert.equal(nextPollDelay(-5), POLL_INTERVALS_MS[0]);
    assert.equal(nextPollDelay(0), POLL_INTERVALS_MS[0]);
    assert.equal(nextPollDelay(2), POLL_INTERVALS_MS[2]);
    assert.equal(nextPollDelay(99), POLL_INTERVALS_MS[POLL_INTERVALS_MS.length - 1]);
  });

  it("detects only new open items against baselineIds", () => {
    const baseline = ["seed-pk-01", "seed-pk-02"];
    const found = detectNewlyArrivedId(baseline, [
      { id: "seed-pk-01", code: "PK-01", status: "open" },
      { id: "seed-pk-03", code: "PK-03", status: "done" },
      { id: "seed-pk-04", code: "PK-04", status: "open" },
    ]);
    assert.deepEqual(found, { id: "seed-pk-04", code: "PK-04" });
    assert.equal(
      detectNewlyArrivedId(baseline, [
        { id: "seed-pk-01", code: "PK-01", status: "open" },
        { id: "seed-pk-03", code: "PK-03", status: "done" },
      ]),
      null,
    );
  });

  it("walks side-thread lifecycle and timeout recovery cleanly", () => {
    let job = dispatchReducer(null, {
      type: "SUBMIT_START",
      id: "job-1",
      rawText: "新增登录页",
      mode: "side-thread",
      baselineIds: ["seed-pk-01"],
      startedAt: 1000,
    });
    assert.equal(job?.phase, "submitting");

    // MARK_PARKED before ARRIVED must be ignored
    assert.equal(dispatchReducer(job, { type: "MARK_PARKED" })?.phase, "submitting");

    job = dispatchReducer(job, { type: "ENTER_PROCESSING", conversationId: "conv-1" });
    assert.equal(job?.phase, "processing");
    assert.equal(job?.conversationId, "conv-1");

    job = dispatchReducer(job, { type: "TIMEOUT" });
    assert.equal(job?.phase, "timeout");
    assert.equal(job?.rawText, "新增登录页");

    job = dispatchReducer(job, { type: "RESUME_POLLING", startedAt: 5000 });
    assert.equal(job?.phase, "processing");
    assert.equal(job?.startedAt, 5000);

    job = dispatchReducer(job, { type: "ARRIVED", itemId: "seed-pk-02", code: "PK-02" });
    assert.equal(job?.phase, "arriving");
    assert.equal(job?.arrivedCode, "PK-02");

    job = dispatchReducer(job, { type: "MARK_PARKED" });
    assert.equal(job?.phase, "parked");

    assert.equal(dispatchReducer(job, { type: "RESET" }), null);
  });

  it("preserves rawText on FAIL so user draft is never lost", () => {
    const started = dispatchReducer(null, {
      type: "SUBMIT_START",
      id: "job-2",
      rawText: "修复主题持久化",
      mode: "direct",
      baselineIds: [],
      startedAt: 2000,
    });
    const failed = dispatchReducer(started, { type: "FAIL", error: "network down" });
    assert.equal(failed?.phase, "error");
    assert.equal(failed?.rawText, "修复主题持久化");
    assert.equal(failed?.error, "network down");
  });
});
