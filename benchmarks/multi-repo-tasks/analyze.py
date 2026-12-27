"""Compare the two ways in runs.csv, task by task. Prints the tables of summary.md.

"Chance" is how often a gap this large would show up if Symbolspan made no difference:
20,000 random swaps of the two ways within each task.
"""
import csv
import math
import os
import random

here = os.path.dirname(os.path.abspath(__file__))
tasks = {}
for row in csv.DictReader(open(os.path.join(here, "runs.csv"))):
    tasks.setdefault(row["task"], {})[row["way"]] = row
pairs = [(t["plain"], t["symbolspan"]) for t in tasks.values()]
n = len(pairs)
random.seed(1)

print(f"tasks: {n}")
print("solved without / with:", sum(int(p["solved"]) for p, _ in pairs), "/", sum(int(s["solved"]) for _, s in pairs))
print("tasks solved one way only:", sum(p["solved"] != s["solved"] for p, s in pairs))


def compare(column, ratio):
    a = [float(p[column]) for p, _ in pairs]
    b = [float(s[column]) for _, s in pairs]
    d = [math.log(y / x) if ratio else y - x for x, y in zip(a, b)]
    mean = sum(d) / n
    boot = sorted(sum(random.choices(d, k=n)) / n for _ in range(20000))
    chance = sum(abs(sum(v * random.choice((1, -1)) for v in d) / n) >= abs(mean) - 1e-12 for _ in range(20000)) / 20000

    def show(v):
        return f"{100 * (math.exp(v) - 1):+.0f}%" if ratio else f"{100 * v:+.0f} points"

    print(f"{column}: average {sum(a) / n:.4g} without, {sum(b) / n:.4g} with; "
          f"{show(mean)} ({show(boot[500])} to {show(boot[19499])}), chance {chance:.0%}")


for column in ("tokens", "duration_s", "tool_uses"):
    compare(column, True)
for column in ("required_tests_passed", "existing_tests_passed"):
    compare(column, False)
print("lookups per run:", sum(int(s["lookups"]) for _, s in pairs) / n)
