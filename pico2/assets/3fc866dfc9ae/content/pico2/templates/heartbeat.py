# heartbeat.py -- Print a number every second, without end: stop it with Interrupt.
# Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
# Rights class: content (a MAVILERA sample, written for the application).
#
# This program never finishes on its own. Use Interrupt (Ctrl-C) to stop it; the board then reports KeyboardInterrupt.
import time

n = 0
while True:
    n += 1
    print('heartbeat', n)
    time.sleep(1)
