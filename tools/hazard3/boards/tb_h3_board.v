// tb_h3_board.v -- a testbench of the Tang Nano 9K top of h3_soc (HDL Design Studio DS-7 step 4; the Nexys A7's: tb_h3_nexys.v), for
// Icarus Verilog: it clocks the top at the
// board's frequency, keeps the button released, decodes the UART line (8N1 at BAUD) into characters, and ends when the line has been
// idle for IDLE_BITS bit times after the run ended (the LEDs say so) or after MAX_CYCLES. It prints each character, then one line
// `RESULT exit=<0|1> stop=<0|1> code=<2 bits> overflow=<0|1> cycles=<n>`. A simulation of the RTL, not a board run.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

`timescale 1ns/1ps
module tb_h3_board;
  parameter CLK_HZ = 27000000;
  parameter BAUD = 115200;
  parameter MAX_CYCLES = 4000000;
  parameter IDLE_BITS = 30;
  localparam DIV = CLK_HZ / BAUD;
  reg clk = 0;
  always #(500000000.0 / CLK_HZ) clk = ~clk;

  wire uart_tx;
  wire exited, stopped, overflow;
  wire [7:0] code;
  wire [5:0] led;
  h3_tangnano9k #(.INIT_FILE("h3_program.hex")) dut (.clk(clk), .btn_s1(1'b1), .uart_tx(uart_tx), .led(led));
  assign exited = ~led[1]; assign stopped = ~led[2]; assign overflow = ~led[3]; assign code = {6'd0, ~led[5:4]};

  integer cycles = 0, idle = 0, k;
  reg [7:0] ch;
  always @(posedge clk) begin
    cycles <= cycles + 1;
    idle <= (uart_tx === 1'b1) ? idle + 1 : 0; // the line is unknown until the top's reset
  end

  // the receiver: at a falling edge (start bit) wait half a bit, then sample eight data bits a bit apart
  initial begin
    forever begin
      @(negedge uart_tx);
      repeat (DIV / 2) @(posedge clk);
      for (k = 0; k < 8; k = k + 1) begin
        repeat (DIV) @(posedge clk);
        ch[k] = uart_tx;
      end
      repeat (DIV) @(posedge clk);
      $write("%c", ch);
    end
  end

  initial begin
    wait (((exited || stopped) && idle > IDLE_BITS * DIV) || cycles >= MAX_CYCLES);
    repeat (2) @(posedge clk); // the LEDs settle (the end condition can fire in the cycle the exit is recorded)
    $display("");
    $display("RESULT exit=%0d stop=%0d code=%0d overflow=%0d cycles=%0d", exited, stopped, code, overflow, cycles);
    $finish;
  end
endmodule
