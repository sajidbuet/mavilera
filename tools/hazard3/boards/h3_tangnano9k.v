// h3_tangnano9k.v -- h3_soc on the Sipeed Tang Nano 9K (HDL Design Studio DS-7 step 4; decision F5: "timing-checked" until DS-6's export
// exists). The board's 27 MHz clock drives Hazard3 directly; S1 resets (with a power-on reset); CONSOLE goes out of the UART at 115200
// baud (the on-board USB bridge's serial port); the LEDs (active low; pins from DS-6's board profile, src/hdl/boards/tangnano9k.js on
// hdl/ds-6-hardware) show: led[0] a heartbeat, led[1] the run ended by EXIT, led[2] the run ended at STOP (a trap no handler took),
// led[3] the console FIFO overflowed, led[5:4] bits 1:0 of the exit code. A run that ends holds Hazard3 in reset until S1 is pressed.
// Development only (tools/), not shipped; nothing is claimed about this board until a board runs it (C7).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

module h3_tangnano9k #(
  parameter INIT_FILE = "h3_program.hex"
) (
  input  wire       clk,
  input  wire       btn_s1,
  output wire       uart_tx,
  output wire [5:0] led
);
  // power-on reset and the button, synchronised
  // the reset ends once the button has been released for 2^20 cycles (21 ms at 50 MHz, 39 ms at 27 MHz): contact bounce restarts the count
  // (2026-11-27, on the Nexys A7: one press with a count of 256 cycles gave three runs)
  reg [19:0] por = 20'd0;
  reg [1:0] btn_q = 2'b11;
  always @(posedge clk) begin
    btn_q <= {btn_q[0], btn_s1};
    if (!btn_q[1]) por <= 8'd0;
    else if (!(&por)) por <= por + 20'd1;
  end
  wire rst_n = &por;

  wire tx_valid, exit_valid, fetch_stop;
  wire [7:0] tx_data;
  wire [31:0] exit_code;
  reg done_exit, done_stop;
  reg [1:0] code;
  always @(posedge clk) begin
    if (!rst_n) begin done_exit <= 1'b0; done_stop <= 1'b0; code <= 2'd0; end
    else begin
      if (exit_valid && !done_exit && !done_stop) begin done_exit <= 1'b1; code <= exit_code[1:0]; end
      if (fetch_stop && !done_exit) done_stop <= 1'b1;
    end
  end

  h3_soc #(.INIT_FILE(INIT_FILE)) soc (
    .clk(clk), .rst_n(rst_n && !done_exit && !done_stop),
    .tx_valid(tx_valid), .tx_data(tx_data), .exit_valid(exit_valid), .exit_code(exit_code), .fetch_stop(fetch_stop)
  );

  wire overflow;
  h3_uart_tx #(.CLK_HZ(27000000), .BAUD(115200)) uart (
    .clk(clk), .rst_n(rst_n), .wr(tx_valid), .data(tx_data), .tx(uart_tx), .overflow(overflow)
  );

  reg [23:0] beat = 24'd0;
  always @(posedge clk) beat <= beat + 24'd1;
  assign led = ~{code, overflow, done_stop, done_exit, beat[23]};
endmodule
