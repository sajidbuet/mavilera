# timing.py -- Time a calculation with the microsecond tick counter.
# Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
# Rights class: content (a MAVILERA sample, written for the application).
#
# No hardware needed. The sum is exact; the time depends on the MicroPython build and the clock.
import time

start = time.ticks_us()
total = 0
for n in range(1, 1001):
    total += n * n
elapsed = time.ticks_diff(time.ticks_us(), start)
print('sum of squares 1..1000 =', total)
print('it took', elapsed, 'microseconds')
