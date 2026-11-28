// h3_uart_tx.v -- the console of h3_soc on a board (HDL Design Studio DS-7 step 4; decision F5): each CONSOLE byte (tx_valid, tx_data)
// goes into a FIFO of 2^DEPTH_LOG2 bytes and out of a UART transmitter, 8 data bits, no parity, one stop bit, at BAUD from CLK_HZ.
// The FIFO takes a burst faster than the line (a program writes a byte per store); a byte that finds it full is dropped and
// `overflow` stays set until the reset. Synchronous reset, active low. Development only (tools/), not shipped.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

module h3_uart_tx #(
  parameter CLK_HZ = 27000000,
  parameter BAUD = 115200,
  parameter DEPTH_LOG2 = 9
) (
  input  wire       clk,
  input  wire       rst_n,
  input  wire       wr,
  input  wire [7:0] data,
  output reg        tx,
  output reg        overflow
);
  localparam DIV = CLK_HZ / BAUD;
  localparam IDLE = 2'd0, FETCH = 2'd1, SEND = 2'd2;

  reg [7:0] fifo [0:(1 << DEPTH_LOG2) - 1];
  reg [DEPTH_LOG2:0] wp, rp; // one bit more than the address: full when they differ in that bit only
  wire empty = wp == rp;
  wire full = (wp ^ rp) == (1 << DEPTH_LOG2);
  reg [7:0] rd_q;
  always @(posedge clk) begin
    if (wr && !full) fifo[wp[DEPTH_LOG2-1:0]] <= data;
    rd_q <= fifo[rp[DEPTH_LOG2-1:0]];
  end

  reg [1:0] st;
  reg [9:0] sh;   // stop bit, data, start bit: shifted out from bit 0
  reg [3:0] left; // bits still to send
  reg [15:0] cnt; // clock cycles into the present bit
  always @(posedge clk) begin
    if (!rst_n) begin
      wp <= 0; rp <= 0; st <= IDLE; tx <= 1'b1; overflow <= 1'b0; cnt <= 0; left <= 0; sh <= 10'h3ff;
    end else begin
      if (wr) begin
        if (!full) wp <= wp + 1'b1;
        else overflow <= 1'b1;
      end
      case (st)
        IDLE: if (!empty) st <= FETCH; // rd_q takes the oldest byte at this edge
        FETCH: begin
          sh <= {1'b1, rd_q, 1'b0}; left <= 4'd10; cnt <= 0; rp <= rp + 1'b1; st <= SEND;
        end
        default: begin // SEND: each bit is held DIV cycles
          if (cnt == 0) begin tx <= sh[0]; sh <= {1'b1, sh[9:1]}; end
          if (cnt == DIV - 1) begin
            cnt <= 0; left <= left - 1'b1;
            if (left == 4'd1) st <= IDLE;
          end else cnt <= cnt + 1'b1;
        end
      endcase
    end
  end
endmodule
