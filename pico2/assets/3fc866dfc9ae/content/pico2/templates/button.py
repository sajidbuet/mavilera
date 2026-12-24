# button.py -- Read a push button for five seconds.
# Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
# Rights class: content (a MAVILERA sample, written for the application).
#
# A button between GP14 and GND; the pin has its pull-up resistor on, so it reads 1 until the button is pressed.
from machine import Pin
import time

button = Pin(14, Pin.IN, Pin.PULL_UP)
last = None
for step in range(20):
    now = button.value()
    if now != last:
        print('button', 'released' if now else 'pressed')
        last = now
    time.sleep_ms(250)
print('Done')
