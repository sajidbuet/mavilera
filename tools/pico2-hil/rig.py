# Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: code.
"""rig.py -- the Tang Nano 9K tester of the book rig as an instrument for the pico2 P1-F3 runs (tools/pico2-hil/run.mjs).

Uses the book repository's tester client (code/hil/hil_rig.py, tester gateware HIL1 loaded into the Tang Nano), found through
HIL_RIG_DIR or the sibling checkouts ../book-MAES, ../book-MES-v3a-edit, ../book-MES. Prints one JSON object per call.
    python -I rig.py id
    python -I rig.py measure <seconds>          GP15 (channel DP15): edges, mean period, high and low times, duty
    python -I rig.py pulses <seconds>           GP15 high-pulse widths and the gaps between them (pattern images)
    python -I rig.py runpulse <ms> [<delay_ms>] RUN held low for <ms> after <delay_ms> (reset of the DUT)
    python -I rig.py uart <seconds> [<baud>]    the DUT's UART0 TX (GP0, channel DP0) decoded as text
    python -I rig.py armed <ms>                 opens the tester, prints "armed", then pulses RUN for <ms> when a line arrives on stdin
Development only.
"""
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
CANDIDATES = [os.environ.get("HIL_RIG_DIR")] + [os.path.join(os.path.dirname(REPO), d, "code", "hil")
                                                for d in ("book-MAES", "book-MES-v3a-edit", "book-MES")]
for c in CANDIDATES:
    if c and os.path.exists(os.path.join(c, "hil_rig.py")):
        sys.path.insert(0, c)
        break
else:
    print(json.dumps({"ok": False, "error": "hil_rig.py not found (set HIL_RIG_DIR)"}))
    sys.exit(2)
import hil_rig  # noqa: E402

PORT = os.environ.get("HIL_TESTER_PORT")


def mean(xs):
    return sum(xs) / len(xs) if xs else None


def main(argv):
    cmd = argv[0] if argv else "id"
    t = hil_rig.Tester(PORT)
    try:
        if cmd == "id":
            return {"ok": True, "tester": "HIL1", "levels": format(t.levels(), "016b"), "run": t.level("RUN"), "gp15": t.level("DP15")}
        if cmd == "measure":
            secs = float(argv[1]) if len(argv) > 1 else 2.0
            c = t.capture(["DP15", "RUN"], secs)
            e = c.edges(hil_rig.CH["DP15"])
            highs = [w for _, w in c.high_pulses(hil_rig.CH["DP15"])]
            lows = [e[i + 1][0] - e[i][0] for i in range(len(e) - 1) if e[i][1] == 0]
            per = c.periods(hil_rig.CH["DP15"])
            fd = c.freq_duty(hil_rig.CH["DP15"])
            return {"ok": True, "seconds": secs, "edges": len(e), "period_ms": mean(per) and round(1e3 * mean(per), 3),
                    "high_ms": mean(highs) and round(1e3 * mean(highs), 3), "low_ms": mean(lows) and round(1e3 * mean(lows), 3),
                    "freq_hz": fd and round(fd[0], 4), "duty": fd and round(fd[1], 4), "level_at_end": t.level("DP15")}
        if cmd == "pulses":
            secs = float(argv[1]) if len(argv) > 1 else 3.0
            c = t.capture(["DP15"], secs)
            hp = c.high_pulses(hil_rig.CH["DP15"])
            gaps = [round(1e3 * (hp[i + 1][0] - (hp[i][0] + hp[i][1])), 2) for i in range(len(hp) - 1)]
            return {"ok": True, "seconds": secs, "pulses": len(hp), "widths_ms": [round(1e3 * w, 2) for _, w in hp][:20], "gaps_ms": gaps[:20]}
        if cmd == "runpulse":
            ms = float(argv[1]) if len(argv) > 1 else 10.0
            delay = float(argv[2]) if len(argv) > 2 else 0.0
            time.sleep(delay / 1e3)
            t.run_low(True)
            time.sleep(ms / 1e3)
            t.run_low(False)
            return {"ok": True, "run_low_ms": ms, "after_ms": delay}
        if cmd == "uart":
            # the DUT's UART0 TX (GP0) on tester channel DP0 (book rig link, 1 kOhm), decoded by hil_rig at <baud>
            secs = float(argv[1]) if len(argv) > 1 else 1.0
            baud = float(argv[2]) if len(argv) > 2 else 115200.0
            c = t.capture(["DP0"], secs)
            data = bytes(b for _, b in c.uart_bytes(hil_rig.CH["DP0"], baud))
            return {"ok": True, "seconds": secs, "baud": baud, "bytes": len(data), "text": data.decode("utf-8", "replace")}
        if cmd == "armed":
            # the tester is opened first, then one line on stdin triggers the RUN pulse at once (no process start-up in
            # between): for interruptions near the end of a write that lasts under a second (T13c, 2026-11-23)
            ms = float(argv[1]) if len(argv) > 1 else 10.0
            print("armed", flush=True)
            sys.stdin.readline()
            t0 = time.perf_counter()
            t.run_low(True)
            time.sleep(ms / 1e3)
            t.run_low(False)
            return {"ok": True, "run_low_ms": ms, "armed": True, "pulse_issue_ms": round(1e3 * (time.perf_counter() - t0) - ms, 2)}
        return {"ok": False, "error": f"unknown command {cmd}"}
    finally:
        try:
            t.release_all()
        finally:
            t.close()


if __name__ == "__main__":
    try:
        print(json.dumps(main(sys.argv[1:])))
    except Exception as ex:  # report, never a traceback, to the runner
        print(json.dumps({"ok": False, "error": f"{type(ex).__name__}: {ex}"}))
        sys.exit(1)
