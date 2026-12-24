import StaffLoadError from "@/components/staff/StaffLoadError";
import { useState, useEffect } from "react";
import { Link, useParams, useNavigate } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowLeft, Upload, X, Plus, Trash2, Loader2, ClipboardCheck } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { useStaffSession } from "@/hooks/useStaffSession";
import {
  useStaffBookingDetail,
  useBookingCleaningReport,
  useUpdateCleaningReport,
  uploadCleaningMedia,
} from "@/hooks/useStaffData";
import { 
  useInventoryProducts, 
  useInventoryLocations, 
  useInventoryStock 
} from "@/hooks/useInventoryData";
import { TakePhotoButton } from "@/components/mobile/TakePhotoButton";
import { CheckField, CheckSummary, useCheckFeature } from "@/lib/check-feature";

interface InventoryItem {
  product_id: string;
  product_name: string;
  location_id: string;
  location_name: string;
  status: "stocked" | "low" | "out";
  qty_used: string;
}

export default function CleaningReportForm() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  
  const { data: booking, isLoading: bookingLoading, error: bookingError, refetch: refetchBooking } = useStaffBookingDetail(id || "");
  const { data: existingReport, isLoading: reportLoading, error: reportError, refetch: refetchReport } = useBookingCleaningReport(id || "");
  const { staffMember } = useStaffSession();
  const updateReport = useUpdateCleaningReport();
  
  // Inventory data from DB
  const { data: inventoryProducts, isLoading: productsLoading } = useInventoryProducts();
  const { data: inventoryLocations, isLoading: locationsLoading } = useInventoryLocations();
  const { data: inventoryStock } = useInventoryStock();

  // Form state
  const [cleanerName, setCleanerName] = useState("");
  const [cleanerRole, setCleanerRole] = useState("");
  const [issuesNotes, setIssuesNotes] = useState("");
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  
  // Media uploads state
  const [mediaFrontDoor, setMediaFrontDoor] = useState<string[]>([]);
  const [mediaMainArea, setMediaMainArea] = useState<string[]>([]);
  const [mediaRack, setMediaRack] = useState<string[]>([]);
  const [mediaBathrooms, setMediaBathrooms] = useState<string[]>([]);
  const [mediaKitchen, setMediaKitchen] = useState<string[]>([]);
  const [mediaDeepCleaning, setMediaDeepCleaning] = useState<string[]>([]);
  
  // Checklist state
  const [checkFloors, setCheckFloors] = useState(false);
  const [checkBathrooms, setCheckBathrooms] = useState(false);
  const [checkKitchen, setCheckKitchen] = useState(false);
  const [checkTrashRemoved, setCheckTrashRemoved] = useState(false);
  const [checkEquipmentStored, setCheckEquipmentStored] = useState(false);
  const [checkTablesChairs, setCheckTablesChairs] = useState(false);
  const [checkLightsOff, setCheckLightsOff] = useState(false);
  const [checkOfficeDoor, setCheckOfficeDoor] = useState(false);
  const [checkDoorLocked, setCheckDoorLocked] = useState(false);
  const [checkDeepCleaning, setCheckDeepCleaning] = useState(false);

  const [uploading, setUploading] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // check feature
  const check = useCheckFeature([
    { name: "frontDoorMedia", ok: mediaFrontDoor.length > 0, label: "front door photo", message: "Please upload front door media." },
    { name: "mainAreaMedia", ok: mediaMainArea.length > 0, label: "main area photo", message: "Please upload main area media." },
    { name: "rackMedia", ok: mediaRack.length > 0, label: "tables and chairs photo", message: "Please upload tables and chairs rack media." },
    { name: "bathroomMedia", ok: mediaBathrooms.length >= 2, label: "bathroom photos", message: "Please upload at least 2 bathroom photos." },
    { name: "kitchenMedia", ok: mediaKitchen.length > 0, label: "kitchen photo", message: "Please upload kitchen media." },
    { name: "deepCleaningMedia", ok: !checkDeepCleaning || mediaDeepCleaning.length > 0, label: "deep cleaning photo", message: "Please upload deep cleaning media." },
  ]);

  // Load existing data
  useEffect(() => {
    if (staffMember) {
      setCleanerName(existingReport?.cleaner_name || staffMember.full_name || "");
      setCleanerRole(existingReport?.cleaner_role || staffMember.role || "");
    }
    
    if (existingReport) {
      setIssuesNotes(existingReport.clean_issues_notes || "");
      if ((existingReport.inventory_items as InventoryItem[])?.length > 0) {
        setInventoryItems(existingReport.inventory_items as InventoryItem[]);
      }
      setMediaFrontDoor(existingReport.media_front_door as string[] || []);
      setMediaMainArea(existingReport.media_main_area as string[] || []);
      setMediaRack(existingReport.media_rack as string[] || []);
      setMediaBathrooms(existingReport.media_bathrooms as string[] || []);
      setMediaKitchen(existingReport.media_kitchen as string[] || []);
      setMediaDeepCleaning(existingReport.media_deep_cleaning as string[] || []);
      setCheckFloors(existingReport.clean_check_floors || false);
      setCheckBathrooms(existingReport.clean_check_bathrooms || false);
      setCheckKitchen(existingReport.clean_check_kitchen || false);
      setCheckTrashRemoved(existingReport.clean_check_trash_removed || false);
      setCheckEquipmentStored(existingReport.clean_check_equipment_stored || false);
      setCheckTablesChairs(existingReport.clean_check_tables_chairs_positioned || false);
      setCheckLightsOff(existingReport.clean_check_lights_off || false);
      setCheckOfficeDoor(existingReport.clean_check_office_door_closed || false);
      setCheckDoorLocked(existingReport.clean_check_door_locked || false);
      setCheckDeepCleaning(existingReport.clean_check_deep_cleaning_done || false);
    }
  }, [existingReport, staffMember]);

  const handleFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    fieldId: string,
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    maxFiles: number
  ) => {
    const files = e.target.files;
    if (!files || !id) return;
    
    setUploading(fieldId);
    try {
      const urls: string[] = [];
      for (let i = 0; i < Math.min(files.length, maxFiles); i++) {
        const url = await uploadCleaningMedia(files[i], id, fieldId);
        urls.push(url);
      }
      setter(prev => [...prev, ...urls].slice(0, maxFiles));
      toast({ title: "Files uploaded successfully" });
    } catch (error) {
      toast({ title: "Upload failed", variant: "destructive" });
    } finally {
      setUploading(null);
    }
  };

  const removeMedia = (setter: React.Dispatch<React.SetStateAction<string[]>>, index: number) => {
    setter(prev => prev.filter((_, i) => i !== index));
  };

  const updateInventoryItem = (index: number, field: keyof InventoryItem, value: string) => {
    setInventoryItems(prev => prev.map((item, i) => 
      i === index ? { ...item, [field]: value } : item
    ));
  };

  const addInventoryItem = () => {
    setInventoryItems(prev => [...prev, { 
      product_id: "", 
      product_name: "", 
      location_id: "", 
      location_name: "",
      status: "stocked", 
      qty_used: "" 
    }]);
  };

  const removeInventoryItem = (index: number) => {
    setInventoryItems(prev => prev.filter((_, i) => i !== index));
  };

  const validateForm = (): string | null => {
    if (mediaFrontDoor.length === 0) return "Front door media is required";
    if (mediaMainArea.length === 0) return "Main area media is required";
    if (mediaRack.length === 0) return "Tables & chairs rack media is required";
    if (mediaBathrooms.length < 2) return "At least 2 bathroom photos are required";
    if (mediaKitchen.length === 0) return "Kitchen media is required";
    if (checkDeepCleaning && mediaDeepCleaning.length === 0) {
      return "Deep cleaning media is required when deep cleaning checkbox is checked";
    }
    return null;
  };

  const handleSubmit = async () => {
    if (submitting) return;
    if (!check.run()) return;
    const validationError = validateForm();
    if (validationError) return;

    setSubmitting(true);
    try {
      const inventoryNeedsUpdate = inventoryItems.some(item => 
        item.status === "low" || item.status === "out"
      );

      await updateReport.mutateAsync({
        bookingId: id!,
        reportData: {
          status: "completed",
          cleaner_name: cleanerName,
          cleaner_role: cleanerRole,
          clean_issues_notes: issuesNotes,
          inventory_update_needed: inventoryNeedsUpdate,
          inventory_items: inventoryItems as any,
          media_front_door: mediaFrontDoor as any,
          media_main_area: mediaMainArea as any,
          media_rack: mediaRack as any,
          media_bathrooms: mediaBathrooms as any,
          media_kitchen: mediaKitchen as any,
          media_deep_cleaning: mediaDeepCleaning as any,
          clean_check_floors: checkFloors,
          clean_check_bathrooms: checkBathrooms,
          clean_check_kitchen: checkKitchen,
          clean_check_trash_removed: checkTrashRemoved,
          clean_check_equipment_stored: checkEquipmentStored,
          clean_check_tables_chairs_positioned: checkTablesChairs,
          clean_check_lights_off: checkLightsOff,
          clean_check_office_door_closed: checkOfficeDoor,
          clean_check_door_locked: checkDoorLocked,
          clean_check_deep_cleaning_done: checkDeepCleaning,
          completed_at: new Date().toISOString(),
        },
      });

      // Ticket and inventory are handled by the server call above. The GHL
      // sync is a follow-up: the report is already saved if it fails.
      const { data: ghlData, error: ghlError } = await supabase.functions.invoke("sync-to-ghl", {
        body: { booking_id: id },
      });
      // sync-to-ghl answers 200 with ok:false when GHL rejects the update.
      const ghlFailed = !!ghlError || (ghlData as { ok?: boolean } | null)?.ok === false;
      if (ghlFailed) console.warn("[cleaning-report] GHL sync failed", ghlError ?? ghlData);

      toast(
        ghlFailed
          ? {
              title: "Cleaning report saved",
              description: "The office's CRM did not update. Tell the office the report is in.",
            }
          : { title: "Cleaning report submitted successfully" },
      );
      navigate(`/staff/bookings/${id}`);
    } catch (error) {
      toast({
        title: "Failed to submit report",
        description: error instanceof Error ? error.message : (error as { message?: string })?.message ?? "Please try again",
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  // Block access for Production and Assistant roles (after all hooks: React
  // requires the same hook order on every render).
  if (staffMember?.role === 'Production' || staffMember?.role === 'Assistant') {
    return (
      <div className="space-y-6">
        <Card>
          <CardContent className="py-12 text-center">
            <ClipboardCheck className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold mb-2">Access Restricted</h3>
            <p className="text-muted-foreground mb-4">
              Cleaning reports are not available for your role ({staffMember.role}).
            </p>
            <Button asChild>
              <Link to="/staff">Back to My Bookings</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }
  
  if (bookingLoading || reportLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    );
  }

  // 1dfqjx6wzvp: a failed load is not "Not Found", and a report we could not
  // read must not open as a blank form that overwrites the saved one.
  if ((bookingError && !booking) || (reportError && existingReport === undefined)) {
    return (
      <StaffLoadError
        what="this cleaning report"
        error={bookingError || reportError}
        onRetry={() => { refetchBooking(); refetchReport(); }}
      />
    );
  }

  if (!booking) {
    return (
      <div className="space-y-6">
        <Link to="/staff" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Link>
        <Card>
          <CardContent className="py-12 text-center">
            <p className="text-muted-foreground">Booking not found.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl mx-auto" data-confirm-leave="Leave this report? Changes you haven't submitted will be lost.">
      <Link 
        to={`/staff/bookings/${id}`} 
        className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4 mr-2" />
        Back to Booking
      </Link>

      <div>
        <h1 className="text-2xl font-bold text-foreground">Cleaning Report</h1>
        <p className="text-muted-foreground">{booking.reservation_number}</p>
      </div>

      {/* Instructions */}
      <Card className="bg-muted/50">
        <CardContent className="py-4">
          <p className="text-sm text-muted-foreground">
            Who fills it: Assigned cleaning staff. When: After the event. 
            The staff member will upload this report to the specific reservation they are assigned to.
          </p>
        </CardContent>
      </Card>

      {/* Basic Info */}
      <Card>
        <CardHeader>
          <CardTitle>Staff Information</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="cleanerName">Cleaner Name</Label>
              <Input
                id="cleanerName"
                value={cleanerName}
                onChange={(e) => setCleanerName(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cleanerRole">Role</Label>
              <Input
                id="cleanerRole"
                value={cleanerRole}
                onChange={(e) => setCleanerRole(e.target.value)}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Media Uploads */}
      <CheckField check={check} name="frontDoorMedia">
      <MediaUploadSection
        title="Front Door Closed & Locked"
        description="Show the front door closed. The angle must clearly indicate it's locked (deadbolt/bar if visible)."
        fieldId="front_door"
        files={mediaFrontDoor}
        maxFiles={1}
        uploading={uploading}
        onUpload={(e) => handleFileUpload(e, "front_door", setMediaFrontDoor, 1)}
        onRemove={(i) => removeMedia(setMediaFrontDoor, i)}
        required
      />
      </CheckField>

      <CheckField check={check} name="mainAreaMedia">
      <MediaUploadSection
        title="Main Event Area: Stage, Screen, All Cleared"
        description="Show the stage and screen. Show the entire main area clean, with no trash, no items on tables, and the floor clean."
        fieldId="main_area"
        files={mediaMainArea}
        maxFiles={3}
        uploading={uploading}
        onUpload={(e) => handleFileUpload(e, "main_area", setMediaMainArea, 3)}
        onRemove={(i) => removeMedia(setMediaMainArea, i)}
        required
      />
      </CheckField>

      <CheckField check={check} name="rackMedia">
      <MediaUploadSection
        title="Tables & Chairs on the Rack"
        description="Show tables and chairs properly stacked on the rack. Include the rack space area clean."
        fieldId="rack"
        files={mediaRack}
        maxFiles={3}
        uploading={uploading}
        onUpload={(e) => handleFileUpload(e, "rack", setMediaRack, 3)}
        onRemove={(i) => removeMedia(setMediaRack, i)}
        required
      />
      </CheckField>

      <CheckField check={check} name="bathroomMedia">
      <MediaUploadSection
        title="Bathrooms (Both): After Cleaning"
        description="Show both bathrooms clean. Show floor, toilet, sink areas clearly."
        fieldId="bathrooms"
        files={mediaBathrooms}
        maxFiles={4}
        uploading={uploading}
        onUpload={(e) => handleFileUpload(e, "bathrooms", setMediaBathrooms, 4)}
        onRemove={(i) => removeMedia(setMediaBathrooms, i)}
        required
        minRequired={2}
      />
      </CheckField>

      <CheckField check={check} name="kitchenMedia">
      <MediaUploadSection
        title="Kitchen: Trash Removed + Cans Set Up"
        description="All trash bags must be gone from the kitchen and event areas. Show the two trash cans with: Current bag installed, One extra bag folded under the current bag."
        fieldId="kitchen"
        files={mediaKitchen}
        maxFiles={3}
        uploading={uploading}
        onUpload={(e) => handleFileUpload(e, "kitchen", setMediaKitchen, 3)}
        onRemove={(i) => removeMedia(setMediaKitchen, i)}
        required
      />
      </CheckField>

      <CheckField check={check} name="deepCleaningMedia">
      <MediaUploadSection
        title="Deep Cleaning (Only if applicable)"
        description="If deep cleaning was performed, upload additional images of: Frames / wall decor cleaned, Chair rack space cleaned, Table storage clean, Any special detailed areas cleaned"
        fieldId="deep_cleaning"
        files={mediaDeepCleaning}
        maxFiles={6}
        uploading={uploading}
        onUpload={(e) => handleFileUpload(e, "deep_cleaning", setMediaDeepCleaning, 6)}
        onRemove={(i) => removeMedia(setMediaDeepCleaning, i)}
        required={checkDeepCleaning}
      />
      </CheckField>

      {/* Checklist */}
      <Card>
        <CardHeader>
          <CardTitle>Cleaning Checklist</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <ChecklistItem
            checked={checkFloors}
            onCheckedChange={setCheckFloors}
            label="Floors swept and/or mopped in all used areas."
          />
          <ChecklistItem
            checked={checkBathrooms}
            onCheckedChange={setCheckBathrooms}
            label="Bathrooms cleaned (toilets, sinks, mirrors, floor)."
          />
          <ChecklistItem
            checked={checkKitchen}
            onCheckedChange={setCheckKitchen}
            label="Kitchen surfaces and main working areas cleaned."
          />
          <ChecklistItem
            checked={checkTrashRemoved}
            onCheckedChange={setCheckTrashRemoved}
            label="All trash bags removed and disposed in the correct location."
          />
          <ChecklistItem
            checked={checkEquipmentStored}
            onCheckedChange={setCheckEquipmentStored}
            label="All venue equipment is stored safely in its correct storage location."
          />
          <ChecklistItem
            checked={checkTablesChairs}
            onCheckedChange={setCheckTablesChairs}
            label="All chairs and tables are placed in their correct designated locations."
          />
          <ChecklistItem
            checked={checkLightsOff}
            onCheckedChange={setCheckLightsOff}
            label="All lights are turned off."
          />
          <ChecklistItem
            checked={checkOfficeDoor}
            onCheckedChange={setCheckOfficeDoor}
            label="Office door is fully closed after cleaning is finalized."
          />
          <ChecklistItem
            checked={checkDoorLocked}
            onCheckedChange={setCheckDoorLocked}
            label="Front door is locked and secured."
          />
          <ChecklistItem
            checked={checkDeepCleaning}
            onCheckedChange={setCheckDeepCleaning}
            label="Deep cleaning performed for this event."
          />
        </CardContent>
      </Card>

      {/* Inventory Check */}
      <Card>
        <CardHeader>
          <CardTitle>Inventory Check</CardTitle>
          <CardDescription>
            Select products from the dropdown and report their status. Items marked as "low" or "out" will trigger a restock notification.
            <br />
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {(productsLoading || locationsLoading) ? (
            <div className="flex items-center justify-center py-4">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              <span className="ml-2 text-muted-foreground">Loading inventory...</span>
            </div>
          ) : (
            <>
              {inventoryItems.map((item, index) => (
                <div key={index} className="flex flex-col sm:flex-row gap-3 p-3 border rounded-lg bg-muted/30">
                  {/* Location Select */}
                  <div className="flex-1 space-y-1">
                    <Label className="text-xs text-muted-foreground">Location</Label>
                    <Select
                      value={item.location_id}
                      onValueChange={(value) => {
                        const location = inventoryLocations?.find(l => l.id === value);
                        setInventoryItems(prev => prev.map((it, i) => 
                          i === index ? { 
                            ...it, 
                            location_id: value,
                            location_name: location?.name || ""
                          } : it
                        ));
                      }}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select location..." />
                      </SelectTrigger>
                      <SelectContent>
                        {inventoryLocations?.map((location) => (
                          <SelectItem key={location.id} value={location.id}>
                            {location.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Product Select */}
                  <div className="flex-1 space-y-1">
                    <Label className="text-xs text-muted-foreground">Product / Producto</Label>
                    <Select
                      value={item.product_id}
                      onValueChange={(value) => {
                        const product = inventoryProducts?.find(p => p.id === value);
                        setInventoryItems(prev => prev.map((it, i) => 
                          i === index ? { 
                            ...it, 
                            product_id: value,
                            product_name: product?.name || ""
                          } : it
                        ));
                      }}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select product..." />
                      </SelectTrigger>
                      <SelectContent>
                        {inventoryProducts?.map((product) => (
                          <SelectItem key={product.id} value={product.id}>
                            {product.name} ({product.unit})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Status Select */}
                  <div className="w-full sm:w-32 space-y-1">
                    <Label className="text-xs text-muted-foreground">Status / Estado</Label>
                    <Select
                      value={item.status}
                      onValueChange={(value) => updateInventoryItem(index, "status", value)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="stocked">✅ Stocked</SelectItem>
                        <SelectItem value="low">⚠️ Low</SelectItem>
                        <SelectItem value="out">❌ Out</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Qty Used */}
                  <div className="w-full sm:w-24 space-y-1">
                    <Label className="text-xs text-muted-foreground">Qty Used</Label>
                    <Input
                      placeholder="0"
                      type="number"
                      min="0"
                      value={item.qty_used}
                      onChange={(e) => updateInventoryItem(index, "qty_used", e.target.value)}
                    />
                  </div>

                  {/* Remove Button */}
                  <div className="flex items-end">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => removeInventoryItem(index)}
                      className="text-destructive hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
              
              {inventoryItems.length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-4">
                  No items added. Click "Add Item" to report inventory usage.
                </p>
              )}
              
              <Button variant="outline" size="sm" onClick={addInventoryItem}>
                <Plus className="h-4 w-4 mr-2" />
                Add Item
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      {/* Notes / Maintenance */}
      <Card>
        <CardHeader>
          <CardTitle>Notes / Maintenance Issues</CardTitle>
          <CardDescription>
            Maintenance issues, damages, or anything that needs follow-up.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Textarea
            value={issuesNotes}
            onChange={(e) => setIssuesNotes(e.target.value)}
            placeholder="Describe any issues found..."
            rows={4}
          />
          {issuesNotes.trim() && (
            <p className="text-sm text-muted-foreground mt-2">
              ⚠️ A maintenance ticket will be created automatically when you submit this report.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Submit */}
      <CheckSummary check={check} />
      <div className="flex justify-end gap-4">
        <Button variant="outline" asChild>
          <Link to={`/staff/bookings/${id}`}>Cancel</Link>
        </Button>
        <Button onClick={handleSubmit} disabled={submitting}>
          {submitting && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          Submit Report
        </Button>
      </div>
    </div>
  );
}

// Media Upload Section Component
function MediaUploadSection({
  title,
  description,
  fieldId,
  files,
  maxFiles,
  uploading,
  onUpload,
  onRemove,
  required,
  minRequired,
}: {
  title: string;
  description: string;
  fieldId: string;
  files: string[];
  maxFiles: number;
  uploading: string | null;
  onUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onRemove: (index: number) => void;
  required?: boolean;
  minRequired?: number;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          {title}
          {required && <span className="text-destructive">*</span>}
        </CardTitle>
        <CardDescription>
          <span className="block">{description}</span>
          {minRequired && (
            <span className="block mt-1 text-xs">Minimum {minRequired} file(s) required</span>
          )}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-wrap gap-3">
          {files.map((url, index) => (
            <div key={index} className="relative group">
              <img
                src={url}
                alt={`${fieldId} ${index + 1}`}
                className="h-24 w-24 object-cover rounded-md border border-border"
              />
              {/* ST2-22: always visible; phones have no hover, so a wrong photo could not be removed. */}
              <button
                type="button"
                onClick={() => onRemove(index)}
                aria-label="Remove photo"
                className="absolute -top-2 -right-2 bg-destructive text-destructive-foreground rounded-full p-1.5 shadow-md"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
          {files.length < maxFiles && (
            <label className="h-24 w-24 border-2 border-dashed border-border rounded-md flex items-center justify-center cursor-pointer hover:border-primary transition-colors">
              {uploading === fieldId ? (
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              ) : (
                <Upload className="h-6 w-6 text-muted-foreground" />
              )}
              <input
                type="file"
                accept="image/*,video/*"
                multiple={maxFiles > 1}
                onChange={onUpload}
                className="hidden"
                disabled={uploading !== null}
              />
            </label>
          )}
          {files.length < maxFiles && (
            <TakePhotoButton onChange={onUpload} disabled={uploading !== null} className="h-24 w-24 flex-col px-1 text-xs" />
          )}
        </div>
      </CardContent>
    </Card>
  );
}

// Checklist Item Component
function ChecklistItem({
  checked,
  onCheckedChange,
  label,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
}) {
  return (
    <label className="flex items-start space-x-3 cursor-pointer">
      <Checkbox
        checked={checked}
        onCheckedChange={onCheckedChange}
        className="mt-1"
      />
      <span className="text-sm">{label}</span>
    </label>
  );
}
