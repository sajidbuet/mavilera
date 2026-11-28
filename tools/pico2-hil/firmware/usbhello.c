// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: code.
// USB-stdio test for the serial monitor (pico2 P1-F3, HIL-06): a line per second, GP15 toggles, typed characters echoed in [ ].
#include <stdio.h>
#include "pico/stdlib.h"

#define LED 15

int main(void) {
    stdio_init_all();
    gpio_init(LED);
    gpio_set_dir(LED, GPIO_OUT);
    unsigned n = 0;
    absolute_time_t next = make_timeout_time_ms(1000);
    while (true) {
        int c = getchar_timeout_us(1000);
        if (c >= 0) printf("[%c]", c == '\r' ? '\n' : c);
        if (absolute_time_diff_us(get_absolute_time(), next) <= 0) {
            next = delayed_by_ms(next, 1000);
            gpio_xor_mask(1u << LED);
            printf("usbhello %u\n", n++);
        }
    }
}
