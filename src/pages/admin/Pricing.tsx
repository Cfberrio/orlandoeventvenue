import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Save, Loader2, DollarSign, Package, Wrench, Percent, Wine } from "lucide-react";
import { usePricingAdmin, VenuePricingItem } from "@/hooks/usePricing";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { useQueryClient } from "@tanstack/react-query";
import { catalogSaveError, REQUIRED_CATALOG_KEYS } from "@/lib/catalogAdmin";
import { CheckField, CheckSummary, useCheckFeature } from "@/lib/check-feature";

type Category = "rental" | "package" | "service" | "bar_service" | "fee";

const CATEGORY_LABELS: Record<Category, string> = {
  rental: "Venue Rental",
  package: "Production Packages",
  service: "Optional Services",
  bar_service: "Bar Packages",
  fee: "Fees & Percentages",
};

const CATEGORY_ICONS: Record<Category, typeof DollarSign> = {
  rental: DollarSign,
  package: Package,
  service: Wrench,
  bar_service: Wine,
  fee: Percent,
};

// E-2 (86e40ach2): bar packages were stored here but never shown.
const CATEGORY_ORDER: Category[] = ["rental", "package", "service", "bar_service", "fee"];

const PRICE_UNIT_LABELS: Record<string, string> = {
  per_hour: "/hr",
  per_unit: "/unit",
  per_guest: "/guest",
  flat: "flat",
  percentage: "%",
};

interface FormState {
  category: Category;
  item_key: string;
  label: string;
  description: string;
  price: string;
  price_unit: string;
  extra_fee: string;
  is_active: boolean;
  sort_order: string;
}

const EMPTY_FORM: FormState = {
  category: "service",
  item_key: "",
  label: "",
  description: "",
  price: "",
  price_unit: "flat",
  extra_fee: "0",
  is_active: true,
  sort_order: "50",
};

export default function Pricing() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: items, isLoading } = usePricingAdmin();

  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // Everything valid except the field being checked, so each rule only sees its own field.
  const validEditableValues = {
    ...form, item_key: "", description: "", is_active: true, label: "Catalog item", price: "0", extra_fee: "0", sort_order: "0",
  };
  const priceProblem = catalogSaveError({ ...validEditableValues, item_key: form.item_key, price: form.price });

  // check feature
  const check = useCheckFeature([
    {
      name: "label",
      ok: !catalogSaveError({ ...validEditableValues, label: form.label }),
      label: "label",
      message: "Please enter a label.",
    },
    {
      name: "price",
      ok: !priceProblem,
      label: "price",
      message: form.price.trim() && priceProblem ? `${priceProblem}.` : "Please enter a price.",
    },
    {
      name: "extra-fee",
      ok: !catalogSaveError({ ...validEditableValues, extra_fee: form.extra_fee }),
      label: "extra fee",
      message: "Please enter a valid non-negative extra fee.",
    },
    {
      name: "sort-order",
      ok: !catalogSaveError({ ...validEditableValues, sort_order: form.sort_order }),
      label: "sort order",
      message: "Please enter a valid sort order.",
    },
  ]);

  const groupedItems = CATEGORY_ORDER.reduce<Record<Category, VenuePricingItem[]>>((acc, cat) => {
    acc[cat] = (items ?? []).filter((i) => (i.category as Category) === cat);
    return acc;
  }, { rental: [], package: [], service: [], bar_service: [], fee: [] });

  const openEditDialog = (item: VenuePricingItem) => {
    check.reset();
    setEditingId(item.id);
    setForm({
      category: item.category as Category,
      item_key: item.item_key,
      label: item.label,
      description: item.description ?? "",
      price: String(item.price),
      price_unit: item.price_unit,
      extra_fee: String(item.extra_fee ?? 0),
      is_active: item.is_active,
      sort_order: String(item.sort_order),
    });
    setIsDialogOpen(true);
  };

  // E-2: every change goes through admin_update_catalog_item (validated,
  // audited). Key, category and unit are fixed: checkout only knows them.
  const saveItem = async (itemKey: string, values: {
    label: string; description: string | null; price: number; extra_fee: number; is_active: boolean; sort_order: number;
  }) => {
    const { error } = await supabase.rpc("admin_update_catalog_item" as never, {
      p_item_key: itemKey,
      p_label: values.label,
      p_description: values.description,
      p_price: values.price,
      p_extra_fee: values.extra_fee,
      p_is_active: values.is_active,
      p_sort_order: values.sort_order,
    } as never);
    if (error) throw error;
    queryClient.invalidateQueries({ queryKey: ["venue-pricing-admin"] });
    queryClient.invalidateQueries({ queryKey: ["venue-pricing"] });
    queryClient.invalidateQueries({ queryKey: ["bar-packages"] });
  };

  const handleSave = async () => {
    if (saving) return;
    if (!check.run()) return;
    if (!editingId) return;
    const problem = catalogSaveError(form);
    if (problem) {
      toast({ title: problem, variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      await saveItem(form.item_key, {
        label: form.label.trim(),
        description: form.description.trim() || null,
        price: Number(form.price),
        extra_fee: Number(form.extra_fee) || 0,
        is_active: form.is_active,
        sort_order: parseInt(form.sort_order) || 0,
      });
      toast({ title: "Pricing item updated", description: "The booking page and checkout use the new values now." });
      check.reset();
      setIsDialogOpen(false);
    } catch (err: any) {
      console.error("Error saving pricing item:", err);
      toast({ title: "Failed to save", description: err?.message || "Unknown error", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (item: VenuePricingItem) => {
    setTogglingId(item.id);
    try {
      await saveItem(item.item_key, {
        label: item.label,
        description: item.description,
        price: Number(item.price),
        extra_fee: Number(item.extra_fee) || 0,
        is_active: !item.is_active,
        sort_order: item.sort_order,
      });
    } catch (err: any) {
      toast({ title: "Failed to toggle", description: err?.message, variant: "destructive" });
    } finally {
      setTogglingId(null);
    }
  };

  const formatPrice = (item: VenuePricingItem) => {
    const price = Number(item.price);
    if (item.price_unit === "percentage") return `${price}%`;
    return `$${price.toFixed(2)}${PRICE_UNIT_LABELS[item.price_unit] !== "flat" ? PRICE_UNIT_LABELS[item.price_unit] : ""}`;
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Pricing & Packages</h1>
          <p className="text-muted-foreground mt-1">
            Manage venue rental rates, production packages, services, and fees
          </p>
        </div>
      </div>

      <p className="text-sm text-muted-foreground">
        Changes apply right away to the booking page, checkout and new add-on invoices. Bookings already made keep the
        price they were sold at. New kinds of services need a code change first (checkout must know how to charge
        them), so there is no "Add Item" here.
      </p>

      {CATEGORY_ORDER.map((category) => {
        const categoryItems = groupedItems[category];
        const IconComponent = CATEGORY_ICONS[category];

        return (
          <Card key={category}>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-lg">
                <IconComponent className="h-5 w-5" />
                {CATEGORY_LABELS[category]}
                <Badge variant="secondary" className="ml-2">{categoryItems.length}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {categoryItems.length === 0 ? (
                <p className="text-sm text-muted-foreground py-4 text-center">No items in this category</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Label</TableHead>
                      <TableHead>Key</TableHead>
                      <TableHead className="text-right">Price</TableHead>
                      <TableHead className="text-right">Extra Fee</TableHead>
                      <TableHead className="text-center">Active</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {categoryItems.map((item) => (
                      <TableRow key={item.id} className={!item.is_active ? "opacity-50" : ""}>
                        <TableCell>
                          <div>
                            <span className="font-medium">{item.label}</span>
                            {item.description && (
                              <p className="text-xs text-muted-foreground mt-0.5 max-w-xs truncate">
                                {item.description}
                              </p>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <code className="text-xs bg-muted px-1.5 py-0.5 rounded">{item.item_key}</code>
                        </TableCell>
                        <TableCell className="text-right font-semibold">
                          {formatPrice(item)}
                        </TableCell>
                        <TableCell className="text-right">
                          {Number(item.extra_fee) > 0 ? `$${Number(item.extra_fee).toFixed(2)}` : "—"}
                        </TableCell>
                        <TableCell className="text-center">
                          <Switch
                            checked={item.is_active}
                            onCheckedChange={() => handleToggleActive(item)}
                            disabled={togglingId === item.id || (item.is_active && REQUIRED_CATALOG_KEYS.has(item.item_key))}
                            title={REQUIRED_CATALOG_KEYS.has(item.item_key) ? "Every booking needs this item" : undefined}
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <Button variant="ghost" size="sm" onClick={() => openEditDialog(item)}>
                            Edit
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        );
      })}

      {/* Add/Edit Dialog */}
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit Pricing Item</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Category</Label>
                <Select
                  value={form.category}
                  onValueChange={(v) => setForm({ ...form, category: v as Category })}
                  disabled
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CATEGORY_ORDER.map((c) => (
                      <SelectItem key={c} value={c}>{CATEGORY_LABELS[c]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>Item Key</Label>
                <Input
                  value={form.item_key}
                  onChange={(e) => setForm({ ...form, item_key: e.target.value })}
                  placeholder="e.g. package_premium"
                  disabled
                />
              </div>
            </div>

            <CheckField check={check} name="label" className="space-y-2">
              <Label>Label</Label>
              <Input
                value={form.label}
                onChange={(e) => setForm({ ...form, label: e.target.value })}
                placeholder="e.g. Premium Package"
              />
            </CheckField>

            <div className="space-y-2">
              <Label>Description</Label>
              <Textarea
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Shown to customers in booking form"
                rows={2}
              />
            </div>

            <div className="grid grid-cols-3 gap-4">
              <CheckField check={check} name="price" className="space-y-2">
                <Label>Price</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.price}
                  onChange={(e) => setForm({ ...form, price: e.target.value })}
                  placeholder="0.00"
                />
              </CheckField>

              <div className="space-y-2">
                <Label>Unit</Label>
                <Select
                  value={form.price_unit}
                  onValueChange={(v) => setForm({ ...form, price_unit: v })}
                  disabled
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="flat">Flat</SelectItem>
                    <SelectItem value="per_hour">Per Hour</SelectItem>
                    <SelectItem value="per_unit">Per Unit</SelectItem>
                    <SelectItem value="per_guest">Per Guest</SelectItem>
                    <SelectItem value="percentage">Percentage</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <CheckField check={check} name="extra-fee" className="space-y-2">
                <Label>Extra Fee</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.extra_fee}
                  onChange={(e) => setForm({ ...form, extra_fee: e.target.value })}
                  placeholder="0.00"
                />
              </CheckField>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <CheckField check={check} name="sort-order" className="space-y-2">
                <Label>Sort Order</Label>
                <Input
                  type="number"
                  value={form.sort_order}
                  onChange={(e) => setForm({ ...form, sort_order: e.target.value })}
                />
              </CheckField>
              <div className="flex items-end gap-2 pb-1">
                <Switch
                  checked={form.is_active}
                  onCheckedChange={(v) => setForm({ ...form, is_active: v })}
                  disabled={form.is_active && REQUIRED_CATALOG_KEYS.has(form.item_key)}
                />
                <Label>Active</Label>
              </div>
            </div>
          </div>

          <CheckSummary check={check} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? (
                <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Saving...</>
              ) : (
                <><Save className="h-4 w-4 mr-2" />Update</>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
