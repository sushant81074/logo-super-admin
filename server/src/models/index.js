const mongoose = require("mongoose");

const { Schema } = mongoose;

// ---- The provider's own people ----

const ROLES = ["owner", "admin", "finance", "support", "viewer"];

const User = mongoose.model(
  "User",
  new Schema(
    {
      name: { type: String, required: true },
      email: { type: String, required: true, unique: true, lowercase: true, trim: true },
      password: { type: String, required: true },
      role: { type: String, enum: ROLES, default: "viewer" },
      disabled: { type: Boolean, default: false },
      last_login_at: { type: Date, default: null },
    },
    { timestamps: true },
  ),
);

// A sign-in: the cookie holds a random token, only its hash is stored.
const Session = mongoose.model(
  "Session",
  new Schema(
    {
      hash: { type: String, required: true, unique: true },
      user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
      ip: String,
      user_agent: String,
      expires_at: { type: Date, required: true, index: { expires: 0 } },
    },
    { timestamps: true },
  ),
);

// ---- Clients (each one a panel: its own backend, player site and admin panel) ----

const Client = mongoose.model(
  "Client",
  new Schema(
    {
      // The panel's PLATFORM_CLIENT_CODE.
      code: { type: String, required: true, unique: true, lowercase: true, trim: true },
      name: { type: String, required: true },
      // white_label: we host and run it and take a share; sold: the client
      // bought the panel (we may still host / maintain it for a fee).
      model: { type: String, enum: ["white_label", "sold"], default: "white_label" },
      // Where this server reaches the panel's API (an origin, no path).
      api_url: { type: String, required: true },
      domains: { player: { type: String, default: "" }, admin: { type: String, default: "" } },
      // The panel's PLATFORM_KEY, encrypted with MASTER_KEY.
      key_enc: { type: String, required: true },
      key_rotated_at: { type: Date, default: null },
      contact: { name: { type: String, default: "" }, email: { type: String, default: "" }, phone: { type: String, default: "" } },
      plan: {
        currency: { type: String, default: "INR" },
        // Revenue share (white label): this percent of the month's GGR or NGR (never below 0).
        share_basis: { type: String, enum: ["ggr", "ngr"], default: "ggr" },
        share_percent: { type: Number, default: 0, min: 0, max: 100 },
        // A fixed fee every month (white label platform fee, or a sold panel's hosting / maintenance).
        monthly_fee: { type: Number, default: 0, min: 0 },
        // The least we invoice for a month (0 = none).
        minimum: { type: Number, default: 0, min: 0 },
        due_days: { type: Number, default: 7, min: 0 },
        grace_days: { type: Number, default: 3, min: 0 },
        // What happens when an invoice is still unpaid after due + grace.
        overdue_action: { type: String, enum: ["none", "admin_locked", "suspended"], default: "admin_locked" },
      },
      notes: { type: String, default: "" },
      tags: { type: [String], default: [] },
      archived: { type: Boolean, default: false },
      // Set while the panel is locked for an unpaid invoice (lifted when it is paid).
      billing_lock: { type: new Schema({ level: String, invoice: Schema.Types.ObjectId, at: Date }, { _id: false }), default: null },
      // The latest we heard from the panel.
      status: {
        reachable: { type: Boolean, default: null },
        level: { type: String, default: "unknown" },
        message: { type: String, default: "" },
        version: { type: String, default: "" },
        players: { type: Number, default: null },
        latency_ms: { type: Number, default: null },
        error: { type: String, default: "" },
        checked_at: { type: Date, default: null },
      },
    },
    { timestamps: true },
  ),
);

// ---- Billing ----

const invoiceSchema = new Schema(
    {
      number: { type: String, required: true, unique: true },
      client: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
      // "YYYY-MM" for monthly invoices; null for one-off ones.
      month: { type: String, default: null },
      lines: [{ _id: false, label: String, amount: Number }],
      // The client's month as reported by its panel when the invoice was made.
      basis: { type: Schema.Types.Mixed, default: null },
      total: { type: Number, required: true },
      currency: { type: String, default: "INR" },
      status: { type: String, enum: ["draft", "issued", "paid", "void"], default: "draft", index: true },
      issued_at: Date,
      due_at: Date,
      paid_at: Date,
      paid_amount: { type: Number, default: 0 },
      note: { type: String, default: "" },
      created_by: { type: String, default: "" },
    },
    { timestamps: true },
);
invoiceSchema.index({ client: 1, month: 1 });
const Invoice = mongoose.model("Invoice", invoiceSchema);

const Payment = mongoose.model(
  "Payment",
  new Schema(
    {
      client: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
      invoice: { type: Schema.Types.ObjectId, ref: "Invoice", default: null },
      amount: { type: Number, required: true, min: 0.01 },
      method: { type: String, default: "bank" },
      reference: { type: String, default: "" },
      received_at: { type: Date, default: Date.now },
      note: { type: String, default: "" },
      by: { type: String, default: "" },
    },
    { timestamps: true },
  ),
);

const Counter = mongoose.model("Counter", new Schema({ _id: String, seq: { type: Number, default: 0 } }));

/** The next number in a named sequence. */
const nextSeq = async (name) => (await Counter.findOneAndUpdate({ _id: name }, { $inc: { seq: 1 } }, { upsert: true, new: true })).seq;

// ---- Everything the provider's people do ----

const auditSchema = new Schema(
    {
      actor: { type: String, default: "" },
      action: { type: String, required: true },
      client: { type: Schema.Types.ObjectId, ref: "Client", default: null, index: true },
      detail: { type: Schema.Types.Mixed, default: {} },
      ip: String,
    },
    { timestamps: true },
);
auditSchema.index({ createdAt: -1 });
const Audit = mongoose.model("Audit", auditSchema);

module.exports = { User, Session, Client, Invoice, Payment, Counter, Audit, nextSeq, ROLES };
