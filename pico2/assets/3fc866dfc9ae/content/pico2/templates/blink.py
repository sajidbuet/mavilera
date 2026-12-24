# blink.py -- Blink the on-board LED five times.
# Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
# Rights class: content (a MAVILERA sample, written for the application).
#
# The LED of a Pico 2 is on GP25. On a Pico 2 W, GP25 belongs to the wireless chip and the LED is behind it: the program
# then uses Pin('LED'), which reaches it through the wireless chip.
from machine import Pin
import sys
import time

pico_w = 'Pico 2 W' in sys.implementation._machine
led = Pin('LED', Pin.OUT) if pico_w else Pin(25, Pin.OUT)
for i in range(5):
    led.value(1)
    print('LED on')
    time.sleep_ms(300)
    led.value(0)
    print('LED off')
    time.sleep_ms(300)
print('Done')
