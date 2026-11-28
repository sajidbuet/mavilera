// h3_sevenseg.v -- eight hexadecimal digits on the Nexys A7's multiplexed seven-segment display (HDL Design Studio DS-7 step 4, the
// display the author asked for on 2026-11-27). Common anodes through transistors: "both the AN0..7 and the CA..G/DP signals are driven
// low when active", and each digit should be driven once every 1 to 16 ms (Digilent, Nexys A7 Reference Manual, section 9.1). Digit k
// shows value[4k+3:4k]; each is lit for 2^REFRESH_LOG2 clock cycles (2^16 at 50 MHz: 1.3 ms, the eight in 10.5 ms). `dp` lights the
// decimal points it marks. Development only (tools/), not shipped.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

module h3_sevenseg #(
  parameter REFRESH_LOG2 = 16
) (
  input  wire        clk,
  input  wire [31:0] value,
  input  wire [7:0]  dp,
  output reg  [6:0]  seg_n, // {CG, CF, CE, CD, CC, CB, CA}, low = lit
  output reg         dp_n,
  output reg  [7:0]  an_n,  // low = the digit is driven
  output wire        tick   // one cycle per digit period (for debouncing)
);
  reg [REFRESH_LOG2+2:0] cnt = 0;
  always @(posedge clk) cnt <= cnt + 1'b1;
  wire [2:0] digit = cnt[REFRESH_LOG2+2:REFRESH_LOG2];
  assign tick = &cnt[REFRESH_LOG2-1:0];

  wire [3:0] nib = value >> {digit, 2'b00};
  reg [6:0] seg; // {g, f, e, d, c, b, a}, high = lit
  always @* begin
    case (nib)
      4'h0: seg = 7'b0111111; 4'h1: seg = 7'b0000110; 4'h2: seg = 7'b1011011; 4'h3: seg = 7'b1001111;
      4'h4: seg = 7'b1100110; 4'h5: seg = 7'b1101101; 4'h6: seg = 7'b1111101; 4'h7: seg = 7'b0000111;
      4'h8: seg = 7'b1111111; 4'h9: seg = 7'b1101111; 4'ha: seg = 7'b1110111; 4'hb: seg = 7'b1111100;
      4'hc: seg = 7'b0111001; 4'hd: seg = 7'b1011110; 4'he: seg = 7'b1111001; default: seg = 7'b1110001;
    endcase
  end
  always @(posedge clk) begin
    seg_n <= ~seg;
    dp_n <= ~dp[digit];
    an_n <= ~(8'b1 << digit);
  end
endmodule
