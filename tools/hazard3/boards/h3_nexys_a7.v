// h3_nexys_a7.v -- h3_soc on the Digilent Nexys A7-100T (HDL Design Studio DS-7 step 4; decision F5: built and run on the board; the
// seven-segment display and single stepping the author asked for on 2026-11-27). Pins: Digilent's Nexys-A7-100T-Master.xdc
// (h3_nexys_a7.xdc). Development only (tools/), not shipped.
//
// Clocks. The board's 100 MHz (E3), divided by 2^CLK_DIV_LOG2 (1: 50 MHz; Hazard3 does not meet 100 MHz), drives two global buffers:
// `clk` (BUFG) runs everything but Hazard3's system; `core_clk` (BUFGCE, the same source) clocks h3_soc on the edges where `ce` is 1.
// Every register of this top that follows the system is in `clk`'s domain and acts only on edges with `ce`, so a run, a step of one
// cycle and a step of one instruction count, print and stop alike.
//
// Controls. CPU_RESETN resets (held until released for 2^20 cycles: contact bounce restarts the count). SW15 off: Hazard3 runs.
// SW15 on: it waits; BTNC advances one clock cycle, BTNU clocks until one instruction retires (at most 255 cycles). SW[2:0] chooses
// what the display shows (eight hexadecimal digits):
//   0 the PC of the last instruction that retired      4 the PC of the last instruction that trapped (an ecall, a fault)
//   1 that instruction's encoding                        5 the exit code (EXIT's word)
//   2 instructions retired since the reset               6 console bytes sent
//   3 clock cycles since the reset                       7 cycles in which no instruction retired (3 minus 2)
// The decimal point of digit 0 lights in step mode. "Retired" is Hazard3's own RVFI trace port (h3_soc built with
// HAZARD3_RVFI_STANDALONE): an instruction crossing from M to write-back, a trapping one included.
// LEDs: 0 heartbeat, 1 the run ended by EXIT, 2 the run ended at STOP (a trap no handler took), 3 the console FIFO overflowed, 4 step
// mode, 5 an instruction retired at the last enabled edge, 6 an instruction fetch in its address phase now, 7 a load or store in its
// address phase now, 15:8 bits 7:0 of the exit code. A run that ends holds Hazard3 in reset until CPU_RESETN is pressed: it ends at the
// edge that completes the store to EXIT, or at the first fetch from STOP, so the instructions still in the pipeline then (at STOP: the
// handler's last one or two) do not retire.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

module h3_nexys_a7 #(
  parameter INIT_FILE = "h3_program.hex",
  parameter CLK_DIV_LOG2 = 1,   // 0: 100 MHz, 1: 50 MHz, 2: 25 MHz
  parameter POR_BITS = 20,      // the reset's release count (2^20 cycles)
  parameter DEBOUNCE_BITS = 4,  // a button counts as pressed after 2^DEBOUNCE_BITS steady display ticks (16 x 1.3 ms at 50 MHz)
  parameter REFRESH_LOG2 = 16
) (
  input  wire        CLK100MHZ,
  input  wire        CPU_RESETN,
  input  wire        BTNC,
  input  wire        BTNU,
  input  wire [2:0]  SW,        // SW0..SW2: what the display shows (SW8 and SW9 sit in a 1.8 V bank: not used)
  input  wire        SW15,      // step mode
  output wire        UART_RXD_OUT,
  output wire [15:0] LED,
  output wire        CA, CB, CC, CD, CE, CF, CG, DP,
  output wire [7:0]  AN
);
  localparam CLK_HZ = 100000000 >> CLK_DIV_LOG2;

  // ---- clocks --------------------------------------------------------------------------------------------------------------
  wire src;
  generate if (CLK_DIV_LOG2 == 0) begin : direct
    assign src = CLK100MHZ;
  end else begin : divided
    reg [CLK_DIV_LOG2-1:0] div = 0;
    always @(posedge CLK100MHZ) div <= div + 1'b1;
    assign src = div[CLK_DIV_LOG2-1];
  end endgenerate
  wire clk, core_clk, ce;
  BUFG bufg (.I(src), .O(clk));
  BUFGCE bufgce (.I(src), .CE(ce), .O(core_clk));

  // ---- reset ---------------------------------------------------------------------------------------------------------------
  reg [POR_BITS-1:0] por = 0;
  reg [1:0] rst_q = 2'b00;
  always @(posedge clk) begin
    rst_q <= {rst_q[0], CPU_RESETN};
    if (!rst_q[1]) por <= 0;
    else if (!(&por)) por <= por + 1'b1;
  end
  wire rst_n = &por;

  // ---- the system ----------------------------------------------------------------------------------------------------------
  wire tx_valid, exit_valid, fetch_stop, trace_valid, trace_trap, trace_fetch, trace_data;
  wire [7:0] tx_data;
  wire [31:0] exit_code, trace_pc, trace_insn;
  reg done_exit, done_stop;
  h3_soc #(.INIT_FILE(INIT_FILE)) soc (
    .clk(core_clk), .rst_n(rst_n && !done_exit && !done_stop),
    .tx_valid(tx_valid), .tx_data(tx_data), .exit_valid(exit_valid), .exit_code(exit_code), .fetch_stop(fetch_stop),
    .trace_valid(trace_valid), .trace_pc(trace_pc), .trace_insn(trace_insn), .trace_trap(trace_trap),
    .trace_fetch(trace_fetch), .trace_data(trace_data)
  );

  // ---- display and buttons -------------------------------------------------------------------------------------------------
  reg [31:0] shown;
  wire tick;
  h3_sevenseg #(.REFRESH_LOG2(REFRESH_LOG2)) disp (.clk(clk), .value(shown), .dp({7'd0, SW15}),
    .seg_n({CG, CF, CE, CD, CC, CB, CA}), .dp_n(DP), .an_n(AN), .tick(tick));

  // a button is pressed once it has read 1 at 2^DEBOUNCE_BITS consecutive ticks; `*_go` is one cycle at the press
  reg [1:0] c_q = 0, u_q = 0;
  reg [DEBOUNCE_BITS-1:0] c_n = 0, u_n = 0;
  reg c_on = 0, u_on = 0, c_go = 0, u_go = 0;
  always @(posedge clk) begin
    c_q <= {c_q[0], BTNC}; u_q <= {u_q[0], BTNU};
    c_go <= 1'b0; u_go <= 1'b0;
    if (tick) begin
      if (!c_q[1]) begin c_n <= 0; c_on <= 1'b0; end
      else if (!(&c_n)) c_n <= c_n + 1'b1;
      else if (!c_on) begin c_on <= 1'b1; c_go <= 1'b1; end
      if (!u_q[1]) begin u_n <= 0; u_on <= 1'b0; end
      else if (!(&u_n)) u_n <= u_n + 1'b1;
      else if (!u_on) begin u_on <= 1'b1; u_go <= 1'b1; end
    end
  end

  // ---- stepping: `ce` enables the next edge of core_clk ----------------------------------------------------------------------
  reg [1:0] step_q = 0;
  always @(posedge clk) step_q <= {step_q[0], SW15};
  wire step_mode = step_q[1];
  reg ce_q = 0;        // the last edge of clk was an edge of core_clk
  reg cycle_go = 0;    // one cycle to advance
  reg insn_go = 0;     // advancing until an instruction retires
  reg [7:0] insn_cycles = 0;
  wire retired = ce_q && trace_valid; // an instruction retired at the last edge of core_clk
  assign ce = !step_mode || cycle_go || (insn_go && !retired);
  always @(posedge clk) begin
    ce_q <= ce;
    cycle_go <= step_mode && c_go;
    if (!step_mode || !rst_n) begin insn_go <= 1'b0; insn_cycles <= 0; end
    else if (u_go && !insn_go) begin insn_go <= 1'b1; insn_cycles <= 0; end
    else if (insn_go && (retired || &insn_cycles)) insn_go <= 1'b0;
    else if (insn_go) insn_cycles <= insn_cycles + 1'b1;
  end

  // ---- what the system did, counted on the edges of core_clk -----------------------------------------------------------------
  reg [31:0] cycles, n_retired, last_pc, last_insn, trap_pc, code, n_tx;
  always @(posedge clk) begin
    if (!rst_n) begin
      done_exit <= 1'b0; done_stop <= 1'b0; cycles <= 0; n_retired <= 0; last_pc <= 0; last_insn <= 0; trap_pc <= 0; code <= 0; n_tx <= 0;
    end else begin
      if (ce && !done_exit && !done_stop) cycles <= cycles + 1'b1;
      if (retired) begin
        n_retired <= n_retired + 1'b1; last_pc <= trace_pc; last_insn <= trace_insn;
        if (trace_trap) trap_pc <= trace_pc;
      end
      if (ce && tx_valid) n_tx <= n_tx + 1'b1;
      if (ce && exit_valid && !done_exit && !done_stop) begin done_exit <= 1'b1; code <= exit_code; end
      if (ce && fetch_stop && !done_exit) done_stop <= 1'b1;
    end
  end
  always @(posedge clk) begin
    case (SW[2:0])
      3'd0: shown <= last_pc;     3'd1: shown <= last_insn; 3'd2: shown <= n_retired;   3'd3: shown <= cycles;
      3'd4: shown <= trap_pc;     3'd5: shown <= code;      3'd6: shown <= n_tx;        default: shown <= cycles - n_retired;
    endcase
  end

  // ---- console ---------------------------------------------------------------------------------------------------------------
  wire overflow;
  h3_uart_tx #(.CLK_HZ(CLK_HZ), .BAUD(115200)) uart (
    .clk(clk), .rst_n(rst_n), .wr(ce && tx_valid), .data(tx_data), .tx(UART_RXD_OUT), .overflow(overflow)
  );

  reg [25:0] beat = 26'd0;
  always @(posedge clk) beat <= beat + 26'd1;
  // LED5: whether the last enabled edge retired an instruction, held while the clock waits
  reg retired_seen = 0;
  always @(posedge clk) if (ce_q) retired_seen <= trace_valid;
  assign LED = {code[7:0], trace_data, trace_fetch, retired_seen, step_mode, overflow, done_stop, done_exit, beat[25 - CLK_DIV_LOG2]};
endmodule
