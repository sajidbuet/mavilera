// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: code.
// HIL-07 (C and assembly, SDK-built part) for the pico2 board checks (tools/pico2-hil/). Development only.
// C calls an assembly function (casm_pattern.S) for each GP15 high time, and the assembly calls back into C (casm_count) to
// count its calls: GP15 is high for 100, 200, 300 ms in turn, low for 100 ms, and USB stdio prints "casm k <k> high <ms> calls <n>".
#include <stdio.h>
#include "pico/stdlib.h"

#define LED 15

unsigned casm_calls = 0;
void casm_count(void) { casm_calls++; }          // called from the assembly
extern unsigned casm_pattern_ms(unsigned k);    // casm_pattern.S: 100 * (k % 3 + 1), after calling casm_count

int main(void) {
    stdio_init_all();
    gpio_init(LED);
    gpio_set_dir(LED, GPIO_OUT);
    for (unsigned k = 0;; k++) {
        unsigned ms = casm_pattern_ms(k);
        gpio_put(LED, 1); sleep_ms(ms);
        gpio_put(LED, 0); sleep_ms(100);
        printf("casm k %u high %u calls %u\n", k, ms, casm_calls);
    }
}
