// h3_soc.v -- the application's own system around Hazard3 (HDL Design Studio DS-7, roadmap §9.9 step 1; decisions F1, F8, F9): Hazard3's
// hazard3_cpu_1port configured RV32IM with machine-mode traps and fence.i (EXTENSION_A = 0, EXTENSION_C = 0, EXTENSION_ZIFENCEI = 1, the
// rest of hazard3_config.vh's defaults), one clock to both of its clock inputs, debug, interrupts and power control tied off; an AHB-Lite
// memory map of our own (F8):
//
//   0x0000_0000 .. MEM_WORDS*4-1   SRAM (memory `mem`, MEM_WORDS words; the simulator writes the program into it), no wait state
//   0x8000_0000                    CONSOLE: the low byte of a store is a character for the console (tx_valid, tx_data); reads 0
//   0x8000_0004                    EXIT: a store ends the program with the stored word as its exit code (exit_valid, exit_code)
//   0xffff_0000 .. 0xffff_ffff     STOP: the reset value of mtvec; every word reads `jal x0, 0`. An instruction fetch here means a
//                                  trap that no handler of the program's own took (fetch_stop): the simulator ends the run there
//   anything else                  an AHB-Lite error response (two cycles), which Hazard3 takes as an access fault
//
// The SRAM reads synchronously (the address phase's address is registered with the data; FPGA block memories infer from this form)
// and writes in the data phase; a read in the address phase that follows a write to the same word in the data phase gets the written
// bytes from a bypass. Hazard3 itself (Copyright Luke Wren, Apache-2.0) is not in this file; its pinned sources are tools/hazard3/pins.json.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

module h3_soc #(
  parameter MEM_WORDS = 8192, // a power of two: 32 KiB
  parameter INIT_FILE = ""    // DS-7 step 4: an FPGA build's program, one hexadecimal word per line ($readmemh); empty in the simulator
) (
  input  wire        clk,
  input  wire        rst_n,
  output wire        tx_valid,
  output wire [7:0]  tx_data,
  output wire        exit_valid,
  output wire [31:0] exit_code,
  output wire        fetch_stop
`ifdef HAZARD3_RVFI_STANDALONE
  // DS-7 step 4, a board build only (the Nexys A7's display): Hazard3's own RVFI trace port (hazard3_rvfi_standalone_defs.vh, which its
  // author provides for a synthesised processor), each retiring instruction at the M/W boundary, and this system's bus activity
  ,
  output wire        trace_valid, // an instruction retires (or traps) this cycle
  output wire [31:0] trace_pc,
  output wire [31:0] trace_insn,
  output wire        trace_trap,
  output wire        trace_fetch, // an instruction fetch's address phase this cycle
  output wire        trace_data   // a load's or store's address phase this cycle
`endif
);
  localparam AW = $clog2(MEM_WORDS);

  wire [31:0] haddr;
  wire        hwrite;
  wire [1:0]  htrans;
  wire [2:0]  hsize;
  wire [3:0]  hprot;
  wire [31:0] hwdata;
  wire [31:0] hrdata;
  wire        hready;
  wire        hresp;

`ifdef HAZARD3_RVFI_STANDALONE
  `RVFI_WIRES
  assign trace_valid = rvfi_valid; assign trace_pc = rvfi_pc_rdata; assign trace_insn = rvfi_insn; assign trace_trap = rvfi_trap;
`endif
  hazard3_cpu_1port #(
    .EXTENSION_A (0),
    .EXTENSION_C (0),
    .EXTENSION_ZIFENCEI(1),
    .RESET_VECTOR(32'h0000_0000),
    .MTVEC_INIT  (32'hffff_0000)
  ) cpu (
    .clk(clk), .clk_always_on(clk), .rst_n(rst_n),
`ifdef HAZARD3_RVFI_STANDALONE
    `RVFI_CONN ,
`endif
    .pwrup_req(), .pwrup_ack(1'b1), .clk_en(), .unblock_out(), .unblock_in(1'b0),
    .haddr(haddr), .hwrite(hwrite), .htrans(htrans), .hsize(hsize), .hburst(), .hprot(hprot), .hmastlock(), .hmaster(), .hexcl(),
    .hready(hready), .hresp(hresp), .hexokay(1'b1), .hwdata(hwdata), .hrdata(hrdata),
    .fence_i_vld(), .fence_d_vld(), .fence_rdy(1'b1),
    .dbg_req_halt(1'b0), .dbg_req_halt_on_reset(1'b0), .dbg_req_resume(1'b0), .dbg_halted(), .dbg_running(),
    .dbg_data0_rdata(32'h0), .dbg_data0_wdata(), .dbg_data0_wen(), .dbg_instr_data(32'h0), .dbg_instr_data_vld(1'b0),
    .dbg_instr_data_rdy(), .dbg_instr_caught_exception(), .dbg_instr_caught_ebreak(),
    .dbg_sbus_addr(32'h0), .dbg_sbus_write(1'b0), .dbg_sbus_size(2'h0), .dbg_sbus_vld(1'b0), .dbg_sbus_rdy(), .dbg_sbus_err(),
    .dbg_sbus_wdata(32'h0), .dbg_sbus_rdata(),
    .mhartid_val(32'h0), .eco_version(4'h0), .irq(1'b0), .soft_irq(1'b0), .timer_irq(1'b0)
  );

  // ---- address decoding (address phase) --------------------------------------------------------------------------------------
  wire        aph      = htrans[1];
  wire        sel_sram = haddr < MEM_WORDS * 4;
  wire        sel_io   = haddr[31:3] == 29'h1000_0000;
  wire        sel_stop = haddr[31:16] == 16'hffff;
  wire [3:0]  aph_mask = hsize == 3'd0 ? 4'b0001 << haddr[1:0] : hsize == 3'd1 ? (haddr[1] ? 4'b1100 : 4'b0011) : 4'b1111;
  wire [AW-1:0] aph_idx = haddr[AW+1:2];

  assign fetch_stop = aph && sel_stop && !hprot[0];
`ifdef HAZARD3_RVFI_STANDALONE
  assign trace_fetch = aph && !hprot[0];
  assign trace_data = aph && hprot[0];
`endif

  // ---- data phase ------------------------------------------------------------------------------------------------------------
  reg          dph_sram_w;  // a store to the SRAM
  reg          dph_sram_r;  // a read of the SRAM
  reg          dph_io_w;
  reg          dph_io_exit; // the EXIT word (else CONSOLE)
  reg          dph_stop;
  reg          dph_err;     // an error response is due
  reg          err_late;    // its second cycle
  reg [AW-1:0] dph_idx;
  reg [3:0]    dph_mask;

  assign hready = !(dph_err && !err_late);
  assign hresp  = dph_err;

  always @(posedge clk or negedge rst_n) begin
    if (!rst_n) begin
      dph_sram_w <= 1'b0; dph_sram_r <= 1'b0; dph_io_w <= 1'b0; dph_io_exit <= 1'b0; dph_stop <= 1'b0;
      dph_err <= 1'b0; err_late <= 1'b0; dph_idx <= {AW{1'b0}}; dph_mask <= 4'b0;
    end else if (hready) begin
      dph_sram_w  <= aph && sel_sram && hwrite;
      dph_sram_r  <= aph && sel_sram && !hwrite;
      dph_io_w    <= aph && sel_io && hwrite;
      dph_io_exit <= haddr[2];
      dph_stop    <= aph && sel_stop && !hwrite;
      dph_err     <= aph && !sel_sram && !sel_io && !(sel_stop && !hwrite);
      err_late    <= 1'b0;
      dph_idx     <= aph_idx;
      dph_mask    <= aph_mask;
    end else begin
      err_late <= 1'b1;
    end
  end

  // ---- SRAM: synchronous read, byte-lane write, write-to-read bypass ---------------------------------------------------------
  reg [31:0] mem [0:MEM_WORDS-1];
  generate if (INIT_FILE != "") begin : init
    initial $readmemh(INIT_FILE, mem);
  end endgenerate
  reg [31:0] rdata_q;
  reg [3:0]  fwd_mask;
  reg [31:0] fwd_data;
  wire       aph_sram_r = hready && aph && sel_sram && !hwrite;

  always @(posedge clk) begin
    if (aph_sram_r) rdata_q <= mem[aph_idx];
    if (dph_sram_w) begin
      if (dph_mask[0]) mem[dph_idx][7:0]   <= hwdata[7:0];
      if (dph_mask[1]) mem[dph_idx][15:8]  <= hwdata[15:8];
      if (dph_mask[2]) mem[dph_idx][23:16] <= hwdata[23:16];
      if (dph_mask[3]) mem[dph_idx][31:24] <= hwdata[31:24];
    end
    fwd_mask <= aph_sram_r && dph_sram_w && aph_idx == dph_idx ? dph_mask : 4'b0;
    fwd_data <= hwdata;
  end

  wire [31:0] sram_rdata = {fwd_mask[3] ? fwd_data[31:24] : rdata_q[31:24], fwd_mask[2] ? fwd_data[23:16] : rdata_q[23:16],
                            fwd_mask[1] ? fwd_data[15:8]  : rdata_q[15:8],  fwd_mask[0] ? fwd_data[7:0]   : rdata_q[7:0]};

  assign hrdata = dph_sram_r ? sram_rdata : dph_stop ? 32'h0000_006f : 32'h0;

  // ---- console and exit ------------------------------------------------------------------------------------------------------
  assign tx_valid   = dph_io_w && !dph_io_exit;
  assign tx_data    = hwdata[7:0];
  assign exit_valid = dph_io_w && dph_io_exit;
  assign exit_code  = hwdata;
endmodule
