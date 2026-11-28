// gate_soc.v -- the smallest system around Hazard3 for the DS-7 speed gate (HDL Design Studio roadmap §9.9, step 0; decisions F1, F4):
// hazard3_cpu_1port configured RV32IM with machine-mode traps (EXTENSION_A = 0, EXTENSION_C = 0, the rest of hazard3_config.vh's
// defaults), one clock to both of its clock inputs, debug, interrupts and power control tied off; a 4 KiB AHB-Lite SRAM at 0 that answers
// with no wait state (the simulator writes the program into it: memory `mem`); a store to 0x8000_0000 or above appears on `out_valid`
// and `out_data` for one cycle and leaves the SRAM unchanged. Development only (tools/hazard3/speed-gate.mjs); step 1 writes the
// system the application ships. Hazard3 itself is not in this repository (tools/hazard3/fetch.mjs, pins.json).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

module gate_soc (
  input  wire        clk,
  input  wire        rst_n,
  output wire        out_valid,
  output wire [31:0] out_data
);
  wire [31:0] haddr;
  wire        hwrite;
  wire [1:0]  htrans;
  wire [2:0]  hsize;
  wire [31:0] hwdata;
  wire [31:0] hrdata;

  hazard3_cpu_1port #(
    .EXTENSION_A (0),
    .EXTENSION_C (0),
    .RESET_VECTOR(32'h0000_0000),
    .MTVEC_INIT  (32'h0000_0000)
  ) cpu (
    .clk(clk), .clk_always_on(clk), .rst_n(rst_n),
    .pwrup_req(), .pwrup_ack(1'b1), .clk_en(), .unblock_out(), .unblock_in(1'b0),
    .haddr(haddr), .hwrite(hwrite), .htrans(htrans), .hsize(hsize), .hburst(), .hprot(), .hmastlock(), .hmaster(), .hexcl(),
    .hready(1'b1), .hresp(1'b0), .hexokay(1'b1), .hwdata(hwdata), .hrdata(hrdata),
    .fence_i_vld(), .fence_d_vld(), .fence_rdy(1'b1),
    .dbg_req_halt(1'b0), .dbg_req_halt_on_reset(1'b0), .dbg_req_resume(1'b0), .dbg_halted(), .dbg_running(),
    .dbg_data0_rdata(32'h0), .dbg_data0_wdata(), .dbg_data0_wen(), .dbg_instr_data(32'h0), .dbg_instr_data_vld(1'b0),
    .dbg_instr_data_rdy(), .dbg_instr_caught_exception(), .dbg_instr_caught_ebreak(),
    .dbg_sbus_addr(32'h0), .dbg_sbus_write(1'b0), .dbg_sbus_size(2'h0), .dbg_sbus_vld(1'b0), .dbg_sbus_rdy(), .dbg_sbus_err(),
    .dbg_sbus_wdata(32'h0), .dbg_sbus_rdata(),
    .mhartid_val(32'h0), .eco_version(4'h0), .irq(1'b0), .soft_irq(1'b0), .timer_irq(1'b0)
  );

  // AHB-Lite: the address phase is registered; the data phase reads or writes the word at the registered address
  reg [31:0] mem [0:1023];
  reg        dph_write;
  reg        dph_io;
  reg [9:0]  dph_addr;
  reg [3:0]  dph_mask;
  wire       aph = htrans[1];
  wire [3:0] aph_mask = hsize == 3'd0 ? 4'b0001 << haddr[1:0] : hsize == 3'd1 ? (haddr[1] ? 4'b1100 : 4'b0011) : 4'b1111;

  always @(posedge clk) begin
    if (!rst_n) begin
      dph_write <= 1'b0;
      dph_io <= 1'b0;
    end else begin
      dph_write <= aph && hwrite && !haddr[31];
      dph_io <= aph && hwrite && haddr[31];
      dph_addr <= haddr[11:2];
      dph_mask <= aph_mask;
    end
  end

  assign hrdata = mem[dph_addr];

  always @(posedge clk) begin
    if (dph_write) begin
      if (dph_mask[0]) mem[dph_addr][7:0]   <= hwdata[7:0];
      if (dph_mask[1]) mem[dph_addr][15:8]  <= hwdata[15:8];
      if (dph_mask[2]) mem[dph_addr][23:16] <= hwdata[23:16];
      if (dph_mask[3]) mem[dph_addr][31:24] <= hwdata[31:24];
    end
  end

  assign out_valid = dph_io;
  assign out_data = hwdata;
endmodule
