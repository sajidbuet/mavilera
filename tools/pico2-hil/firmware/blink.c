// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: code.
// GP15 blink with a build number, for the pico2 P1-F3 board-load checks (tools/pico2-hil/). Development only.
#include <stdio.h>
#include "pico/stdlib.h"

#define LED 15

#ifdef PAD_KB
// padding in flash, so that a load takes several seconds and an interruption late in the write can be timed (T13, 2026-11-23)
static const unsigned char pad[PAD_KB * 1024] = { 1, 2, 3 };
#endif

int main(void) {
    stdio_init_all();
    gpio_init(LED);
    gpio_set_dir(LED, GPIO_OUT);
    unsigned n = 0;
    while (true) {
#ifdef DOUBLE_FLASH
        for (int i = 0; i < 2; i++) {
            gpio_put(LED, 1); sleep_ms(HALF_MS);
            gpio_put(LED, 0); sleep_ms(HALF_MS);
        }
        sleep_ms(600);
#else
        gpio_put(LED, 1); sleep_ms(HALF_MS);
        gpio_put(LED, 0); sleep_ms(HALF_MS);
#endif
#ifdef PAD_KB
        printf("build %d half %d ms tick %u pad %u\n", BUILD_NO, HALF_MS, n, (unsigned)pad[n % sizeof pad]);
        n++;
#else
        printf("build %d half %d ms tick %u\n", BUILD_NO, HALF_MS, n++);
#endif
    }
}
