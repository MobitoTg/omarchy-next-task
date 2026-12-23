#!/usr/bin/env python3
"""Budgets from the design: saving 1000 tasks < 150 ms (whole helper process, interpreter start
included), choosing the top task at 1000 tasks < 2 ms (Model.js in node).
Run: python3 tests/bench.py   (exit 1 when a budget is missed). Uses temp dirs only."""
import json, os, shutil, statistics, subprocess, sys, tempfile, time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HELPER = ROOT / "helper" / "next-task-store"

NODE = r"""
const fs=require("fs"),vm=require("vm");const c={};vm.createContext(c);
vm.runInContext(fs.readFileSync(process.argv[1],"utf8").replace(".pragma library",""),c);
const M=c;const R=["high","medium","low"];let d=M.newDoc(1700000000000),now=1700000000000;
for(let i=0;i<1000;i++){d=M.reduce(d,"addTask",{name:"task number "+i+" with some words",importance:R[i%3],difficulty:R[(i*7)%3]},now+i).doc}
console.log(JSON.stringify(d));
const N=300;const t0=process.hrtime.bigint();
for(let i=0;i<N;i++)M.focusState(d);
const t1=process.hrtime.bigint();
for(let i=0;i<N;i++)M.selectTopTask(d.tasks.filter(t=>t.projectId===d.activeProjectId));
const t2=process.hrtime.bigint();
process.stderr.write(JSON.stringify({focusState:Number(t1-t0)/N/1e6,selectTopTask:Number(t2-t1)/N/1e6,tasks:d.tasks.length})+"\n");
"""

def main():
    p = subprocess.run(["node", "-e", NODE, "--", str(ROOT / "Model.js")], capture_output=True, text=True, check=True)
    doc, sel = p.stdout, json.loads(p.stderr.strip().splitlines()[-1])
    tmp = tempfile.mkdtemp(prefix="as-bench-")
    try:
        d = os.path.join(tmp, "data"); os.mkdir(d, 0o700)
        times = []
        for _ in range(25):
            t = time.perf_counter()
            r = subprocess.run([sys.executable, str(HELPER), "write", "--dir", d], input=doc.encode(), capture_output=True)
            times.append((time.perf_counter() - t) * 1000)
            assert r.returncode == 0, r.stdout
        times.sort()
        res = {"tasks": sel["tasks"], "doc_bytes": len(doc), "save_ms_median": round(statistics.median(times), 1),
               "save_ms_max": round(times[-1], 1), "focusState_ms": round(sel["focusState"], 3),
               "selectTopTask_ms": round(sel["selectTopTask"], 3)}
        print(json.dumps(res))
        ok = res["tasks"] == 1000 and res["save_ms_max"] < 150 and res["focusState_ms"] < 2 and res["selectTopTask_ms"] < 2
        print("bench:", "within budget" if ok else "OVER BUDGET")
        return 0 if ok else 1
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

if __name__ == "__main__":
    sys.exit(main())
