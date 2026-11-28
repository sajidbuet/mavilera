# fade.py -- Fade an LED up and down with PWM.
# Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
# Rights class: content (a MAVILERA sample, written for the application).
#
# PWM on GP25, the on-board LED of a Pico 2. On a Pico 2 W, GP25 belongs to the wireless chip and its LED cannot be faded,
# so connect an LED with a series resistor from GP15 to GND: the program then uses GP15.
# The duty cycle (0 to 65535) sets how long the pin is high in each period.
from machine import Pin, PWM
import sys
import time

pico_w = 'Pico 2 W' in sys.implementation._machine
pwm = PWM(Pin(15)) if pico_w else PWM(Pin(25))
print('PWM on', 'GP15 (Pico 2 W)' if pico_w else 'GP25')
pwm.freq(1000)
for duty in list(range(0, 65536, 4096)) + list(range(65535, -1, -4096)):
    pwm.duty_u16(duty)
    print('duty', duty)
    time.sleep_ms(100)
pwm.deinit()
print('Done')
