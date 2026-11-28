# hello.py -- The first program: print, the version of MicroPython, a short count-down.
# Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
# Rights class: content (a MAVILERA sample, written for the application).
#
# Nothing is connected: it only prints. The board reports which MicroPython it runs.
import sys
import time

print('Hello from MicroPython')
print('Running:', sys.implementation.name)
for n in range(3, 0, -1):
    print('counting down', n)
    time.sleep_ms(500)
print('Done')
