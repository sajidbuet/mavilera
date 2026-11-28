// sim_xilinx.v -- behavioural models of the two Xilinx clock buffers h3_nexys_a7.v uses, for Icarus Verilog only (never read by a
// synthesis run, where Yosys maps the real primitives): BUFG passes its input; BUFGCE passes the rising edges of I while CE was 1
// at the falling edge before them (CE is taken half a cycle early, so the output never glitches), as a clock enable does.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

module BUFG (input wire I, output wire O);
  assign O = I;
endmodule

module BUFGCE (input wire I, input wire CE, output wire O);
  reg en = 1'b0;
  always @(negedge I) en <= CE;
  assign O = I & en;
endmodule
