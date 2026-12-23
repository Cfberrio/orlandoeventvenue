import type { FieldDef } from "./RecordDialog";
import { CHARGE_TYPE_LABEL, LEASE_STATUS_LABEL } from "@/lib/leases";

const opts = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

export const TENANT_FIELDS: FieldDef[] = [
  { key: "legal_name", label: "Legal name", type: "text", required: true, placeholder: "DELIA & RAUL, LLC" },
  { key: "dba", label: "Doing business as", type: "text", half: true },
  { key: "entity_number", label: "Entity / registration", type: "text", half: true },
  { key: "address", label: "Address", type: "text" },
  {
    key: "status",
    label: "Status",
    type: "select",
    required: true,
    half: true,
    options: [
      { value: "upcoming", label: "Upcoming" },
      { value: "active", label: "Active" },
      { value: "former", label: "Former" },
    ],
  },
  { key: "notes", label: "Notes", type: "textarea" },
];

export const LEASE_FIELDS: FieldDef[] = [
  { key: "title", label: "Lease name", type: "text", required: true, placeholder: "Recurring License Agreement 2027" },
  { key: "status", label: "Status", type: "select", required: true, half: true, options: opts(LEASE_STATUS_LABEL) },
  { key: "rent_due_day", label: "Rent due day of month (1-28)", type: "number", step: "1", half: true },
  { key: "term_start", label: "Term start", type: "date", half: true },
  { key: "term_end", label: "Term end", type: "date", half: true },
  { key: "monthly_rent", label: "Monthly rent ($)", type: "number", half: true },
  { key: "deposit_amount", label: "Deposit required ($)", type: "number", half: true },
  {
    key: "deposit_held",
    label: "Deposit held now ($)",
    type: "number",
    half: true,
    hint: "Update when the deposit is paid or applied.",
  },
  { key: "included_extra_hours", label: "Free extra hours / month", type: "number", half: true },
  { key: "extra_hour_rate", label: "Extra hour, approved ($/hr)", type: "number", half: true },
  { key: "extra_hour_rate_unapproved", label: "Extra hour, unapproved ($/hr)", type: "number", half: true },
  { key: "cleaning_minimum", label: "Deep clean minimum ($)", type: "number", half: true },
  {
    key: "weekend_social_fee",
    label: "Fri/Sat event cleaning fee ($)",
    type: "number",
    half: true,
    hint: "Added to Extra charges when a Friday or Saturday event is approved. Empty = none.",
  },
  {
    key: "event_price",
    label: "Price per event ($)",
    type: "number",
    half: true,
    hint: "Charged when an event is approved. Empty = approving asks for the amount, unless the lease only charges the Fri/Sat fee.",
  },
  { key: "schedule", label: "Schedule", type: "textarea", placeholder: "Mon–Thu 5:00 PM–11:59 PM" },
  { key: "insurance_required", label: "Insurance required", type: "textarea" },
  { key: "insurance_received_at", label: "Insurance certificate received", type: "date", half: true },
  { key: "insurance_expires_at", label: "Insurance expires", type: "date", half: true },
  { key: "terms_notes", label: "Other terms / notes", type: "textarea" },
];

export const SIGNER_FIELDS: FieldDef[] = [
  { key: "name", label: "Name", type: "text", required: true },
  { key: "role", label: "Title / role", type: "text", half: true },
  {
    key: "party",
    label: "Signs for",
    type: "select",
    required: true,
    half: true,
    options: [
      { value: "tenant", label: "Tenant" },
      { value: "guarantor", label: "Guarantor" },
      { value: "venue", label: "OEV (licensor)" },
    ],
  },
  { key: "email", label: "Email", type: "email", half: true },
  { key: "signed_at", label: "Signed on", type: "date", half: true, hint: "Empty = not signed yet." },
  { key: "sign_link", label: "E-sign link", type: "text" },
  { key: "notes", label: "Notes", type: "textarea" },
];

export const CONTACT_FIELDS: FieldDef[] = [
  { key: "name", label: "Name", type: "text", required: true },
  { key: "role", label: "Role", type: "text", half: true, placeholder: "Owner, billing, booth operator..." },
  { key: "phone", label: "Phone", type: "text", half: true },
  { key: "email", label: "Email", type: "email" },
  {
    key: "receives_invoices",
    label: "Gets invoices (the first one is the main recipient, the rest are copied)",
    type: "switch",
  },
  { key: "notes", label: "Notes", type: "textarea" },
];

export const CHARGE_FIELDS: FieldDef[] = [
  { key: "charge_type", label: "Type", type: "select", required: true, half: true, options: opts(CHARGE_TYPE_LABEL) },
  { key: "charge_date", label: "Date", type: "date", required: true, half: true },
  { key: "description", label: "Description", type: "text", required: true, placeholder: "Extra hours 12/18, 4:00–6:00 AM" },
  { key: "quantity", label: "Quantity (hours or units)", type: "number", required: true, half: true },
  { key: "unit_amount", label: "Price each ($)", type: "number", required: true, half: true },
  { key: "notes", label: "Notes", type: "textarea" },
];

/** New charges: extra hours go through EXTRA_HOURS_FIELDS so the free monthly hours are counted. */
export const NEW_CHARGE_FIELDS: FieldDef[] = CHARGE_FIELDS.map((f) =>
  f.key === "charge_type"
    ? { ...f, options: f.options!.filter((o) => o.value !== "extra_hours") }
    : f.key === "quantity"
      ? { ...f, label: "Quantity" }
      : f
);

export const EXTRA_HOURS_FIELDS: FieldDef[] = [
  { key: "charge_date", label: "Date used", type: "date", required: true, half: true },
  {
    key: "quantity",
    label: "Hours used",
    type: "number",
    required: true,
    half: true,
    step: "0.25",
    hint: "Quarter hours: 0.25, 0.5, 1.75...",
  },
  { key: "description", label: "Description", type: "text", required: true, placeholder: "Extra time 12/18, 4:00–6:00 AM" },
  {
    key: "approved",
    label: "Approved in writing before they used it",
    type: "switch",
    hint: "Changes only the rate if the lease has a different unapproved rate.",
  },
  { key: "notes", label: "Notes", type: "textarea", placeholder: "How we know: access log, cameras, staff..." },
];

export const OPEN_ITEM_FIELDS: FieldDef[] = [
  { key: "title", label: "What is pending", type: "text", required: true },
  { key: "owner", label: "Who owes it", type: "text", half: true, placeholder: "D&R, OEV..." },
  { key: "due_date", label: "Due", type: "date", half: true },
  { key: "notes", label: "Notes", type: "textarea" },
];
