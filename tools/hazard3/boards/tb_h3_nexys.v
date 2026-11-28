// tb_h3_nexys.v -- a testbench of h3_nexys_a7.v (HDL Design Studio DS-7 step 4) for Icarus Verilog, with sim_xilinx.v's clock buffers.
// The display refresh and the debouncing run faster than on the board (REFRESH_LOG2 4, DEBOUNCE_BITS 2; the logic is the same).
//   Run mode (SW15 off): decodes the UART as tb_h3_board.v does and prints `RUN exit=.. stop=.. code=.. retired=.. cycles=.. tx=..`.
//   Step mode (SW15 on): presses BTNC (one cycle) three times, checking that the cycle count grows by one each time; then presses BTNU
//   (one instruction) up to STEPS times until the run ends, checking that exactly one instruction retired and that its PC is the next
//   of expect_pcs.hex (the module's instruction-level engine's order, written by board-build.mjs). Prints `STEP ok=<n> bad=<n> ...`.
// A simulation of the RTL, not a board run.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

`timescale 1ns/1ps
module tb_h3_nexys;
  parameter STEP = 0;          // 0: run mode, 1: step mode
  parameter STEPS = 40;
  parameter MAX_CYCLES = 3000000;
  localparam DIV = 100000000 / 115200; // UART bit time in 100 MHz cycles
  reg clk = 0;
  always #5 clk = ~clk;

  reg btnc = 0, btnu = 0;
  wire uart, ca, cb, cc, cd, ce_, cf, cg, dp;
  wire [15:0] led;
  wire [7:0] an;
  h3_nexys_a7 #(.INIT_FILE("h3_program.hex"), .CLK_DIV_LOG2(1), .POR_BITS(8), .DEBOUNCE_BITS(2), .REFRESH_LOG2(4)) dut (
    .CLK100MHZ(clk), .CPU_RESETN(1'b1), .BTNC(btnc), .BTNU(btnu), .SW(3'd0), .SW15(STEP[0] == 1'b1), .UART_RXD_OUT(uart), .LED(led),
    .CA(ca), .CB(cb), .CC(cc), .CD(cd), .CE(ce_), .CF(cf), .CG(cg), .DP(dp), .AN(an));

  integer cycles = 0, idle = 0, k, bitn, ok = 0, bad = 0, c0;
  reg [7:0] ch;
  reg [31:0] expect_pcs [0:1023];
  always @(posedge clk) begin cycles <= cycles + 1; idle <= (uart === 1'b1) ? idle + 1 : 0; end

  initial begin
    forever begin
      @(negedge uart);
      repeat (DIV / 2) @(posedge clk);
      for (bitn = 0; bitn < 8; bitn = bitn + 1) begin repeat (DIV) @(posedge clk); ch[bitn] = uart; end
      repeat (DIV) @(posedge clk);
      $write("%c", ch);
    end
  end

  // a press: held long enough for the debouncer (4 ticks of 2^4 cycles of the 50 MHz clock), then released as long
  task press(input integer which);
    begin
      if (which) btnu = 1; else btnc = 1;
      repeat (400) @(posedge clk);
      btnu = 0; btnc = 0;
      repeat (1500) @(posedge clk); // the step itself: up to 255 cycles of the 50 MHz clock
    end
  endtask

  initial begin
    if (!STEP) begin
      wait (((led[1] || led[2]) && idle > 30 * DIV) || cycles >= MAX_CYCLES);
      repeat (2) @(posedge clk); // the LEDs settle (the end condition can fire in the cycle the exit is recorded)
      $display("");
      $display("RUN exit=%0d stop=%0d code=%0d retired=%0d cycles=%0d tx=%0d", led[1], led[2], dut.code, dut.n_retired, dut.cycles, dut.n_tx);
      // the eight display settings at the end of the run (SW2-SW0 = 0..7), as the display shows them
      $display("SHOW %h %h %h %h %h %h %h %h", dut.last_pc, dut.last_insn, dut.n_retired, dut.cycles, dut.trap_pc, dut.code, dut.n_tx, dut.cycles - dut.n_retired);
    end else begin
      $readmemh("expect_pcs.hex", expect_pcs);
      repeat (2000) @(posedge clk); // the reset
      for (k = 0; k < 3; k = k + 1) begin // BTNC: one cycle each
        c0 = dut.cycles;
        press(0);
        if (dut.cycles == c0 + 1) begin ok = ok + 1; $display("CYCLE %0d %0d %0d", k + 1, dut.cycles, led[5]); end else begin bad = bad + 1; $display("cycle step %0d: %0d -> %0d", k, c0, dut.cycles); end
      end
      // BTNU: one instruction each; the instruction that retired is the next of the engine's order, until the run ends
      for (k = 0; k < STEPS && !(led[1] || led[2]); k = k + 1) begin
        c0 = dut.n_retired;
        press(1);
        if (led[1] || led[2]) $display("the run ended at press %0d (%0d retired)", k, dut.n_retired);
        else if (dut.n_retired == c0 + 1 && dut.last_pc === expect_pcs[c0]) begin
          ok = ok + 1;
          $display("PRESS %0d %h %h %0d %0d %0d", k + 1, dut.last_pc, dut.last_insn, dut.n_retired, dut.cycles, led[5]);
        end
        else begin
          bad = bad + 1;
          $display("press %0d: pc %h retired %0d, expected pc %h retired %0d", k, dut.last_pc, dut.n_retired, expect_pcs[c0], c0 + 1);
        end
      end      $display("STEP ok=%0d bad=%0d retired=%0d cycles=%0d last_pc=%h display=%h", ok, bad, dut.n_retired, dut.cycles, dut.last_pc, dut.shown);
    end
    $finish;
  end
endmodule
