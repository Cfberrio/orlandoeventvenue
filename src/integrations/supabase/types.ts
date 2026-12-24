export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "13.0.5"
  }
  public: {
    Tables: {
      _cron_backup_20260803: {
        Row: {
          active: boolean | null
          backed_up_at: string | null
          command: string | null
          jobid: number | null
          jobname: string | null
          schedule: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean | null
          backed_up_at?: string | null
          command?: string | null
          jobid?: number | null
          jobname?: string | null
          schedule?: string | null
        }
        Update: {
          active?: boolean | null
          backed_up_at?: string | null
          command?: string | null
          jobid?: number | null
          jobname?: string | null
          schedule?: string | null
        }
        Relationships: []
      }
      availability_block_reminders: {
        Row: {
          block_id: string
          booking_id: string
          channel: string | null
          created_at: string
          error_message: string | null
          id: string
          metadata: Json | null
          reminder_type: string
          sent_at: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          block_id: string
          booking_id: string
          channel?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          metadata?: Json | null
          reminder_type: string
          sent_at?: string
          status?: string
          updated_at?: string
        }
        Update: {
          block_id?: string
          booking_id?: string
          channel?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          metadata?: Json | null
          reminder_type?: string
          sent_at?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "availability_block_reminders_block_id_fkey"
            columns: ["block_id"]
            isOneToOne: false
            referencedRelation: "availability_blocks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_block_reminders_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_block_reminders_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "availability_block_reminders_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      availability_blocks: {
        Row: {
          block_type: string
          booking_id: string | null
          created_at: string
          end_date: string
          end_time: string | null
          id: string
          lease_hours_request_id: string | null
          lease_social_request_id: string | null
          lease_tenant_id: string | null
          notes: string | null
          source: string
          start_date: string
          start_time: string | null
        }
        ComputedFields: never
        Insert: {
          block_type: string
          booking_id?: string | null
          created_at?: string
          end_date: string
          end_time?: string | null
          id?: string
          lease_hours_request_id?: string | null
          lease_social_request_id?: string | null
          lease_tenant_id?: string | null
          notes?: string | null
          source: string
          start_date: string
          start_time?: string | null
        }
        Update: {
          block_type?: string
          booking_id?: string | null
          created_at?: string
          end_date?: string
          end_time?: string | null
          id?: string
          lease_hours_request_id?: string | null
          lease_social_request_id?: string | null
          lease_tenant_id?: string | null
          notes?: string | null
          source?: string
          start_date?: string
          start_time?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "availability_blocks_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_blocks_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "availability_blocks_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "availability_blocks_lease_hours_request_id_fkey"
            columns: ["lease_hours_request_id"]
            isOneToOne: false
            referencedRelation: "lease_hours_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_blocks_lease_social_request_id_fkey"
            columns: ["lease_social_request_id"]
            isOneToOne: false
            referencedRelation: "lease_social_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_blocks_lease_tenant_id_fkey"
            columns: ["lease_tenant_id"]
            isOneToOne: false
            referencedRelation: "lease_tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      blackout_dates: {
        Row: {
          created_at: string
          created_by: string | null
          end_date: string
          id: string
          reason: string | null
          start_date: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          end_date: string
          id?: string
          reason?: string | null
          start_date: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          end_date?: string
          id?: string
          reason?: string | null
          start_date?: string
        }
        Relationships: []
      }
      booking_addon_invoices: {
        Row: {
          adjustment_amount: number | null
          adjustment_label: string | null
          admin_action_claimed_at: string | null
          bar_guest_count: number | null
          bar_package: string
          bar_package_label: string | null
          bar_rate_per_guest: number
          bar_setup: boolean
          bar_setup_cost: number
          bar_subtotal: number
          bartender_cost: number
          bartender_end_time: string | null
          bartender_start_time: string | null
          booking_id: string
          created_at: string
          created_by: string | null
          id: string
          line_items: Json | null
          link_created_at: string | null
          money_review_id: string | null
          optional_services_cost: number
          package: string
          package_cost: number
          package_end_time: string | null
          package_start_time: string | null
          paid_at: string | null
          payment_status: string
          payment_url: string | null
          processing_fee: number | null
          processing_fee_pct: number | null
          setup_breakdown: boolean
          stripe_payment_intent_id: string | null
          stripe_session_id: string | null
          tablecloth_color: string | null
          tablecloth_quantity: number
          tablecloths: boolean
          total_amount: number
          total_charged: number | null
          void_reason: string | null
          voided_at: string | null
          voided_by: string | null
        }
        ComputedFields: never
        Insert: {
          adjustment_amount?: number | null
          adjustment_label?: string | null
          admin_action_claimed_at?: string | null
          bar_guest_count?: number | null
          bar_package?: string
          bar_package_label?: string | null
          bar_rate_per_guest?: number
          bar_setup?: boolean
          bar_setup_cost?: number
          bar_subtotal?: number
          bartender_cost?: number
          bartender_end_time?: string | null
          bartender_start_time?: string | null
          booking_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          line_items?: Json | null
          link_created_at?: string | null
          money_review_id?: string | null
          optional_services_cost?: number
          package?: string
          package_cost?: number
          package_end_time?: string | null
          package_start_time?: string | null
          paid_at?: string | null
          payment_status?: string
          payment_url?: string | null
          processing_fee?: number | null
          processing_fee_pct?: number | null
          setup_breakdown?: boolean
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
          tablecloth_color?: string | null
          tablecloth_quantity?: number
          tablecloths?: boolean
          total_amount: number
          total_charged?: number | null
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Update: {
          adjustment_amount?: number | null
          adjustment_label?: string | null
          admin_action_claimed_at?: string | null
          bar_guest_count?: number | null
          bar_package?: string
          bar_package_label?: string | null
          bar_rate_per_guest?: number
          bar_setup?: boolean
          bar_setup_cost?: number
          bar_subtotal?: number
          bartender_cost?: number
          bartender_end_time?: string | null
          bartender_start_time?: string | null
          booking_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          line_items?: Json | null
          link_created_at?: string | null
          money_review_id?: string | null
          optional_services_cost?: number
          package?: string
          package_cost?: number
          package_end_time?: string | null
          package_start_time?: string | null
          paid_at?: string | null
          payment_status?: string
          payment_url?: string | null
          processing_fee?: number | null
          processing_fee_pct?: number | null
          setup_breakdown?: boolean
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
          tablecloth_color?: string | null
          tablecloth_quantity?: number
          tablecloths?: boolean
          total_amount?: number
          total_charged?: number | null
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "booking_addon_invoices_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_addon_invoices_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_addon_invoices_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_addon_invoices_money_review_id_fkey"
            columns: ["money_review_id"]
            isOneToOne: false
            referencedRelation: "booking_money_reviews"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_attachments: {
        Row: {
          booking_id: string
          category: string
          content_type: string
          created_at: string
          description: string | null
          filename: string
          id: string
          size_bytes: number
          storage_path: string
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          category?: string
          content_type: string
          created_at?: string
          description?: string | null
          filename: string
          id?: string
          size_bytes: number
          storage_path: string
          uploaded_by?: string | null
        }
        Update: {
          booking_id?: string
          category?: string
          content_type?: string
          created_at?: string
          description?: string | null
          filename?: string
          id?: string
          size_bytes?: number
          storage_path?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "booking_attachments_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_attachments_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_attachments_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      booking_cleaning_reports: {
        Row: {
          booking_id: string
          clean_check_bathrooms: boolean | null
          clean_check_deep_cleaning_done: boolean | null
          clean_check_door_locked: boolean | null
          clean_check_equipment_stored: boolean | null
          clean_check_floors: boolean | null
          clean_check_kitchen: boolean | null
          clean_check_lights_off: boolean | null
          clean_check_office_door_closed: boolean | null
          clean_check_tables_chairs_positioned: boolean | null
          clean_check_trash_removed: boolean | null
          clean_issues_notes: string | null
          cleaner_id: string | null
          cleaner_name: string | null
          cleaner_role: string | null
          completed_at: string | null
          created_at: string
          damage_found: boolean | null
          damage_notes: string | null
          floors_clean: boolean | null
          id: string
          inventory_items: Json | null
          inventory_update_needed: boolean | null
          issue_resolution_note: string | null
          issue_resolved_at: string | null
          issue_resolved_by: string | null
          media_bathrooms: Json | null
          media_deep_cleaning: Json | null
          media_front_door: Json | null
          media_kitchen: Json | null
          media_main_area: Json | null
          media_rack: Json | null
          restrooms_clean: boolean | null
          scheduled_end: string | null
          scheduled_start: string | null
          started_at: string | null
          status: string
          surfaces_clean: boolean | null
          trash_removed: boolean | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          clean_check_bathrooms?: boolean | null
          clean_check_deep_cleaning_done?: boolean | null
          clean_check_door_locked?: boolean | null
          clean_check_equipment_stored?: boolean | null
          clean_check_floors?: boolean | null
          clean_check_kitchen?: boolean | null
          clean_check_lights_off?: boolean | null
          clean_check_office_door_closed?: boolean | null
          clean_check_tables_chairs_positioned?: boolean | null
          clean_check_trash_removed?: boolean | null
          clean_issues_notes?: string | null
          cleaner_id?: string | null
          cleaner_name?: string | null
          cleaner_role?: string | null
          completed_at?: string | null
          created_at?: string
          damage_found?: boolean | null
          damage_notes?: string | null
          floors_clean?: boolean | null
          id?: string
          inventory_items?: Json | null
          inventory_update_needed?: boolean | null
          issue_resolution_note?: string | null
          issue_resolved_at?: string | null
          issue_resolved_by?: string | null
          media_bathrooms?: Json | null
          media_deep_cleaning?: Json | null
          media_front_door?: Json | null
          media_kitchen?: Json | null
          media_main_area?: Json | null
          media_rack?: Json | null
          restrooms_clean?: boolean | null
          scheduled_end?: string | null
          scheduled_start?: string | null
          started_at?: string | null
          status?: string
          surfaces_clean?: boolean | null
          trash_removed?: boolean | null
          updated_at?: string
        }
        Update: {
          booking_id?: string
          clean_check_bathrooms?: boolean | null
          clean_check_deep_cleaning_done?: boolean | null
          clean_check_door_locked?: boolean | null
          clean_check_equipment_stored?: boolean | null
          clean_check_floors?: boolean | null
          clean_check_kitchen?: boolean | null
          clean_check_lights_off?: boolean | null
          clean_check_office_door_closed?: boolean | null
          clean_check_tables_chairs_positioned?: boolean | null
          clean_check_trash_removed?: boolean | null
          clean_issues_notes?: string | null
          cleaner_id?: string | null
          cleaner_name?: string | null
          cleaner_role?: string | null
          completed_at?: string | null
          created_at?: string
          damage_found?: boolean | null
          damage_notes?: string | null
          floors_clean?: boolean | null
          id?: string
          inventory_items?: Json | null
          inventory_update_needed?: boolean | null
          issue_resolution_note?: string | null
          issue_resolved_at?: string | null
          issue_resolved_by?: string | null
          media_bathrooms?: Json | null
          media_deep_cleaning?: Json | null
          media_front_door?: Json | null
          media_kitchen?: Json | null
          media_main_area?: Json | null
          media_rack?: Json | null
          restrooms_clean?: boolean | null
          scheduled_end?: string | null
          scheduled_start?: string | null
          started_at?: string | null
          status?: string
          surfaces_clean?: boolean | null
          trash_removed?: boolean | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_cleaning_reports_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_cleaning_reports_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_cleaning_reports_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_cleaning_reports_cleaner_id_fkey"
            columns: ["cleaner_id"]
            isOneToOne: false
            referencedRelation: "booking_custodial_staff"
            referencedColumns: ["staff_id"]
          },
          {
            foreignKeyName: "booking_cleaning_reports_cleaner_id_fkey"
            columns: ["cleaner_id"]
            isOneToOne: false
            referencedRelation: "staff_members"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_events: {
        Row: {
          booking_id: string
          channel: string | null
          created_at: string
          event_type: string
          id: string
          metadata: Json | null
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          channel?: string | null
          created_at?: string
          event_type: string
          id?: string
          metadata?: Json | null
        }
        Update: {
          booking_id?: string
          channel?: string | null
          created_at?: string
          event_type?: string
          id?: string
          metadata?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "booking_events_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_events_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_events_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      booking_host_reports: {
        Row: {
          booking_id: string
          created_at: string
          guest_confirm_area_clean: boolean | null
          guest_confirm_bathrooms_ok: boolean | null
          guest_confirm_door_closed: boolean | null
          guest_confirm_trash_bagged: boolean | null
          guest_email: string | null
          guest_name: string | null
          guest_phone: string | null
          has_issue: boolean | null
          id: string
          issue_description: string | null
          issue_resolution_note: string | null
          issue_resolved_at: string | null
          issue_resolved_by: string | null
          notes: string | null
          reviewed_at: string | null
          reviewed_by_id: string | null
          status: string
          submitted_at: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          created_at?: string
          guest_confirm_area_clean?: boolean | null
          guest_confirm_bathrooms_ok?: boolean | null
          guest_confirm_door_closed?: boolean | null
          guest_confirm_trash_bagged?: boolean | null
          guest_email?: string | null
          guest_name?: string | null
          guest_phone?: string | null
          has_issue?: boolean | null
          id?: string
          issue_description?: string | null
          issue_resolution_note?: string | null
          issue_resolved_at?: string | null
          issue_resolved_by?: string | null
          notes?: string | null
          reviewed_at?: string | null
          reviewed_by_id?: string | null
          status?: string
          submitted_at?: string
          updated_at?: string
        }
        Update: {
          booking_id?: string
          created_at?: string
          guest_confirm_area_clean?: boolean | null
          guest_confirm_bathrooms_ok?: boolean | null
          guest_confirm_door_closed?: boolean | null
          guest_confirm_trash_bagged?: boolean | null
          guest_email?: string | null
          guest_name?: string | null
          guest_phone?: string | null
          has_issue?: boolean | null
          id?: string
          issue_description?: string | null
          issue_resolution_note?: string | null
          issue_resolved_at?: string | null
          issue_resolved_by?: string | null
          notes?: string | null
          reviewed_at?: string | null
          reviewed_by_id?: string | null
          status?: string
          submitted_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_host_reports_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_host_reports_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_host_reports_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_host_reports_reviewed_by_id_fkey"
            columns: ["reviewed_by_id"]
            isOneToOne: false
            referencedRelation: "booking_custodial_staff"
            referencedColumns: ["staff_id"]
          },
          {
            foreignKeyName: "booking_host_reports_reviewed_by_id_fkey"
            columns: ["reviewed_by_id"]
            isOneToOne: false
            referencedRelation: "staff_members"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_money_reviews: {
        Row: {
          booking_id: string
          created_at: string
          decision: string | null
          decision_details: Json | null
          details: NonNullable<Json>
          id: string
          kind: string
          resolved_at: string | null
          resolved_by: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          created_at?: string
          decision?: string | null
          decision_details?: Json | null
          details?: NonNullable<Json>
          id?: string
          kind: string
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
        }
        Update: {
          booking_id?: string
          created_at?: string
          decision?: string | null
          decision_details?: Json | null
          details?: NonNullable<Json>
          id?: string
          kind?: string
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_money_reviews_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_money_reviews_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_money_reviews_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      booking_policies: {
        Row: {
          auto_lifecycle_transitions: boolean | null
          created_at: string | null
          description: string | null
          id: string
          include_host_report: boolean | null
          policy_name: string
          requires_payment: boolean | null
          requires_staff_assignment: boolean | null
          send_balance_emails: boolean | null
          send_cleaning_report: boolean | null
          send_customer_confirmation: boolean | null
          send_deposit_emails: boolean | null
          send_pre_event_1d: boolean | null
          send_pre_event_30d: boolean | null
          send_pre_event_7d: boolean | null
          send_staff_assignment_emails: boolean | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          auto_lifecycle_transitions?: boolean | null
          created_at?: string | null
          description?: string | null
          id?: string
          include_host_report?: boolean | null
          policy_name: string
          requires_payment?: boolean | null
          requires_staff_assignment?: boolean | null
          send_balance_emails?: boolean | null
          send_cleaning_report?: boolean | null
          send_customer_confirmation?: boolean | null
          send_deposit_emails?: boolean | null
          send_pre_event_1d?: boolean | null
          send_pre_event_30d?: boolean | null
          send_pre_event_7d?: boolean | null
          send_staff_assignment_emails?: boolean | null
          updated_at?: string | null
        }
        Update: {
          auto_lifecycle_transitions?: boolean | null
          created_at?: string | null
          description?: string | null
          id?: string
          include_host_report?: boolean | null
          policy_name?: string
          requires_payment?: boolean | null
          requires_staff_assignment?: boolean | null
          send_balance_emails?: boolean | null
          send_cleaning_report?: boolean | null
          send_customer_confirmation?: boolean | null
          send_deposit_emails?: boolean | null
          send_pre_event_1d?: boolean | null
          send_pre_event_30d?: boolean | null
          send_pre_event_7d?: boolean | null
          send_staff_assignment_emails?: boolean | null
          updated_at?: string | null
        }
        Relationships: []
      }
      booking_prep_checks: {
        Row: {
          booking_id: string
          done_at: string
          done_by_staff_id: string | null
          id: string
          item: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          done_at?: string
          done_by_staff_id?: string | null
          id?: string
          item: string
        }
        Update: {
          booking_id?: string
          done_at?: string
          done_by_staff_id?: string | null
          id?: string
          item?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_prep_checks_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_prep_checks_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_prep_checks_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_prep_checks_done_by_staff_id_fkey"
            columns: ["done_by_staff_id"]
            isOneToOne: false
            referencedRelation: "booking_custodial_staff"
            referencedColumns: ["staff_id"]
          },
          {
            foreignKeyName: "booking_prep_checks_done_by_staff_id_fkey"
            columns: ["done_by_staff_id"]
            isOneToOne: false
            referencedRelation: "staff_members"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_price_basis: {
        Row: {
          booking_id: string
          created_at: string
          discount_applies_to: string | null
          discount_type: string | null
          discount_value: number | null
          hourly_rate: number | null
          package_rate: number | null
          priced_end_time: string | null
          priced_package_end_time: string | null
          priced_package_start_time: string | null
          priced_start_time: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          created_at?: string
          discount_applies_to?: string | null
          discount_type?: string | null
          discount_value?: number | null
          hourly_rate?: number | null
          package_rate?: number | null
          priced_end_time?: string | null
          priced_package_end_time?: string | null
          priced_package_start_time?: string | null
          priced_start_time?: string | null
          updated_at?: string
        }
        Update: {
          booking_id?: string
          created_at?: string
          discount_applies_to?: string | null
          discount_type?: string | null
          discount_value?: number | null
          hourly_rate?: number | null
          package_rate?: number | null
          priced_end_time?: string | null
          priced_package_end_time?: string | null
          priced_package_start_time?: string | null
          priced_start_time?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_price_basis_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_price_basis_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_price_basis_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      booking_price_snapshots: {
        Row: {
          balance_amount: number
          booking_id: string
          coupon_id: string | null
          created_at: string
          created_by: string
          deposit_amount: number
          deposit_fee: number | null
          deposit_total_charged: number | null
          discount_amount: number
          discount_applies_to: string | null
          discount_code: string | null
          discount_eligible_base: number | null
          discount_type: string | null
          discount_value: number | null
          gross_subtotal: number
          id: string
          lines: Json | null
          note: string | null
          pricing_rates: Json | null
          processing_fee_pct: number | null
          reason: string
          total_amount: number
        }
        ComputedFields: never
        Insert: {
          balance_amount: number
          booking_id: string
          coupon_id?: string | null
          created_at?: string
          created_by?: string
          deposit_amount: number
          deposit_fee?: number | null
          deposit_total_charged?: number | null
          discount_amount?: number
          discount_applies_to?: string | null
          discount_code?: string | null
          discount_eligible_base?: number | null
          discount_type?: string | null
          discount_value?: number | null
          gross_subtotal: number
          id?: string
          lines?: Json | null
          note?: string | null
          pricing_rates?: Json | null
          processing_fee_pct?: number | null
          reason: string
          total_amount: number
        }
        Update: {
          balance_amount?: number
          booking_id?: string
          coupon_id?: string | null
          created_at?: string
          created_by?: string
          deposit_amount?: number
          deposit_fee?: number | null
          deposit_total_charged?: number | null
          discount_amount?: number
          discount_applies_to?: string | null
          discount_code?: string | null
          discount_eligible_base?: number | null
          discount_type?: string | null
          discount_value?: number | null
          gross_subtotal?: number
          id?: string
          lines?: Json | null
          note?: string | null
          pricing_rates?: Json | null
          processing_fee_pct?: number | null
          reason?: string
          total_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "booking_price_snapshots_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_price_snapshots_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_price_snapshots_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      booking_production_reviews: {
        Row: {
          booking_id: string
          cost_per_hour: number | null
          decision: string
          reason: string | null
          reviewed_at: string
          reviewed_by_name: string | null
          reviewed_by_staff_id: string | null
          reviewed_by_user_id: string | null
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          cost_per_hour?: number | null
          decision: string
          reason?: string | null
          reviewed_at?: string
          reviewed_by_name?: string | null
          reviewed_by_staff_id?: string | null
          reviewed_by_user_id?: string | null
        }
        Update: {
          booking_id?: string
          cost_per_hour?: number | null
          decision?: string
          reason?: string | null
          reviewed_at?: string
          reviewed_by_name?: string | null
          reviewed_by_staff_id?: string | null
          reviewed_by_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "booking_production_reviews_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_production_reviews_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_production_reviews_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_production_reviews_reviewed_by_staff_id_fkey"
            columns: ["reviewed_by_staff_id"]
            isOneToOne: false
            referencedRelation: "booking_custodial_staff"
            referencedColumns: ["staff_id"]
          },
          {
            foreignKeyName: "booking_production_reviews_reviewed_by_staff_id_fkey"
            columns: ["reviewed_by_staff_id"]
            isOneToOne: false
            referencedRelation: "staff_members"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_refunds: {
        Row: {
          amount: number
          booking_id: string
          created_at: string
          id: string
          method: string
          note: string | null
          recorded_by: string | null
          refunded_at: string
          stripe_refund_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          booking_id: string
          created_at?: string
          id?: string
          method?: string
          note?: string | null
          recorded_by?: string | null
          refunded_at: string
          stripe_refund_id?: string | null
        }
        Update: {
          amount?: number
          booking_id?: string
          created_at?: string
          id?: string
          method?: string
          note?: string | null
          recorded_by?: string | null
          refunded_at?: string
          stripe_refund_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "booking_refunds_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_refunds_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_refunds_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      booking_revenue_items: {
        Row: {
          amount: number
          booking_id: string
          created_at: string
          description: string | null
          id: string
          is_historical: boolean | null
          item_category: string
          item_type: string | null
          metadata: Json | null
          payment_date: string | null
          payment_split: string | null
          quantity: number | null
          unit_price: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          booking_id: string
          created_at?: string
          description?: string | null
          id?: string
          is_historical?: boolean | null
          item_category: string
          item_type?: string | null
          metadata?: Json | null
          payment_date?: string | null
          payment_split?: string | null
          quantity?: number | null
          unit_price?: number | null
          updated_at?: string
        }
        Update: {
          amount?: number
          booking_id?: string
          created_at?: string
          description?: string | null
          id?: string
          is_historical?: boolean | null
          item_category?: string
          item_type?: string | null
          metadata?: Json | null
          payment_date?: string | null
          payment_split?: string | null
          quantity?: number | null
          unit_price?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_revenue_items_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_revenue_items_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_revenue_items_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      booking_reviews: {
        Row: {
          booking_id: string
          comment: string | null
          created_at: string
          id: string
          rating: number
          review_url: string | null
          reviewer_name: string | null
          source: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          comment?: string | null
          created_at?: string
          id?: string
          rating: number
          review_url?: string | null
          reviewer_name?: string | null
          source: string
        }
        Update: {
          booking_id?: string
          comment?: string | null
          created_at?: string
          id?: string
          rating?: number
          review_url?: string | null
          reviewer_name?: string | null
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_reviews_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_reviews_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_reviews_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      booking_staff_assignments: {
        Row: {
          assignment_role: string
          assignment_type: string | null
          auto_rejected: boolean
          booking_id: string | null
          celebration_surcharge: number | null
          cleaning_type: string | null
          completed_at: string | null
          created_at: string
          customer_contact_due_at: string | null
          customer_contact_required: boolean
          customer_contacted: boolean
          customer_contacted_at: string | null
          customer_contacted_by: string | null
          customer_phone_released: boolean
          customer_phone_released_at: string | null
          hours_worked: number | null
          id: string
          notes: string | null
          pay_hourly_rate: number | null
          pay_label: string | null
          pay_override_amount: number | null
          pay_override_at: string | null
          pay_override_by: string | null
          pay_override_mode: string | null
          pay_override_reason: string | null
          reminder_sent_at: string | null
          response_at: string | null
          response_due_at: string | null
          response_status: string
          scheduled_date: string | null
          scheduled_end_time: string | null
          scheduled_start_time: string | null
          staff_id: string
          started_at: string | null
          status: string | null
          tasks: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assignment_role: string
          assignment_type?: string | null
          auto_rejected?: boolean
          booking_id?: string | null
          celebration_surcharge?: number | null
          cleaning_type?: string | null
          completed_at?: string | null
          created_at?: string
          customer_contact_due_at?: string | null
          customer_contact_required?: boolean
          customer_contacted?: boolean
          customer_contacted_at?: string | null
          customer_contacted_by?: string | null
          customer_phone_released?: boolean
          customer_phone_released_at?: string | null
          hours_worked?: number | null
          id?: string
          notes?: string | null
          pay_hourly_rate?: number | null
          pay_label?: string | null
          pay_override_amount?: number | null
          pay_override_at?: string | null
          pay_override_by?: string | null
          pay_override_mode?: string | null
          pay_override_reason?: string | null
          reminder_sent_at?: string | null
          response_at?: string | null
          response_due_at?: string | null
          response_status?: string
          scheduled_date?: string | null
          scheduled_end_time?: string | null
          scheduled_start_time?: string | null
          staff_id: string
          started_at?: string | null
          status?: string | null
          tasks?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          assignment_role?: string
          assignment_type?: string | null
          auto_rejected?: boolean
          booking_id?: string | null
          celebration_surcharge?: number | null
          cleaning_type?: string | null
          completed_at?: string | null
          created_at?: string
          customer_contact_due_at?: string | null
          customer_contact_required?: boolean
          customer_contacted?: boolean
          customer_contacted_at?: string | null
          customer_contacted_by?: string | null
          customer_phone_released?: boolean
          customer_phone_released_at?: string | null
          hours_worked?: number | null
          id?: string
          notes?: string | null
          pay_hourly_rate?: number | null
          pay_label?: string | null
          pay_override_amount?: number | null
          pay_override_at?: string | null
          pay_override_by?: string | null
          pay_override_mode?: string | null
          pay_override_reason?: string | null
          reminder_sent_at?: string | null
          response_at?: string | null
          response_due_at?: string | null
          response_status?: string
          scheduled_date?: string | null
          scheduled_end_time?: string | null
          scheduled_start_time?: string | null
          staff_id?: string
          started_at?: string | null
          status?: string | null
          tasks?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_staff_assignments_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_staff_assignments_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_staff_assignments_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_staff_assignments_customer_contacted_by_fkey"
            columns: ["customer_contacted_by"]
            isOneToOne: false
            referencedRelation: "booking_custodial_staff"
            referencedColumns: ["staff_id"]
          },
          {
            foreignKeyName: "booking_staff_assignments_customer_contacted_by_fkey"
            columns: ["customer_contacted_by"]
            isOneToOne: false
            referencedRelation: "staff_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_staff_assignments_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "booking_custodial_staff"
            referencedColumns: ["staff_id"]
          },
          {
            foreignKeyName: "booking_staff_assignments_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staff_members"
            referencedColumns: ["id"]
          },
        ]
      }
      bookings: {
        Row: {
          ad_consent: boolean | null
          agree_to_rules: boolean
          alcohol_served: boolean
          balance_amount: number
          balance_fee: number | null
          balance_link_expires_at: string | null
          balance_paid_at: string | null
          balance_payment_url: string | null
          balance_session_id: string | null
          balance_total_charged: number | null
          bar_client_phone_released: boolean
          bar_client_phone_released_at: string | null
          bar_customer_contacted: boolean
          bar_customer_contacted_at: string | null
          bar_customer_contacted_by: string | null
          bar_guest_count: number | null
          bar_internal_notes: string | null
          bar_package: string
          bar_package_label: string | null
          bar_rate_per_guest: number
          bar_setup: boolean
          bar_setup_cost: number
          bar_subtotal: number
          bar_vendor_assigned_at: string | null
          bar_vendor_assignment_id: string | null
          bar_vendor_id: string | null
          bartender_cost: number
          bartender_end_time: string | null
          bartender_start_time: string | null
          base_rental: number
          beer_wine_service: boolean
          booking_origin: Database["public"]["Enums"]["booking_origin"]
          booking_type: Database["public"]["Enums"]["booking_type"]
          cancelled_at: string | null
          cleaning_fee: number
          client_notes: string | null
          company: string | null
          confirmed_at: string | null
          contract_version: string | null
          created_at: string
          deposit_amount: number
          deposit_fee: number | null
          deposit_paid_at: string | null
          deposit_total_charged: number | null
          discount_amount: number | null
          discount_code: string | null
          email: string
          end_time: string | null
          event_date: string
          event_type: string
          event_type_other: string | null
          full_name: string
          ghl_appointment_end_at: string | null
          ghl_appointment_id: string | null
          ghl_appointment_start_at: string | null
          ghl_assigned_user_id: string | null
          ghl_blocked_slot_id: string | null
          ghl_calendar_id: string | null
          ghl_contact_id: string | null
          host_report_step: string | null
          id: string
          initials: string
          internal_notes: Json | null
          ip_address: unknown
          lead_source: string | null
          license_back_path: string | null
          license_front_path: string | null
          lifecycle_status: string
          no_staff_needed: boolean
          number_of_guests: number
          one_hour_report: string
          optional_services: number
          package: Database["public"]["Enums"]["package_type"]
          package_cost: number
          package_end_time: string | null
          package_start_time: string | null
          payment_status: Database["public"]["Enums"]["payment_status"]
          phone: string
          policy_id: string
          pre_event_ready: string
          processing_fee_pct: number | null
          production_survey: Json | null
          required_staff_roles: string[]
          reservation_number: string | null
          series_id: string | null
          setup_breakdown: boolean
          signature: string
          signature_date: string
          signer_name: string
          slot_hold_until: string | null
          source: string | null
          start_time: string | null
          status: Database["public"]["Enums"]["booking_status"]
          stripe_payment_intent_id: string | null
          stripe_session_id: string | null
          tablecloth_color: string | null
          tablecloth_quantity: number
          tablecloths: boolean
          taxes_fees: number
          total_amount: number
          updated_at: string
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          ad_consent?: boolean | null
          agree_to_rules?: boolean
          alcohol_served?: boolean
          balance_amount: number
          balance_fee?: number | null
          balance_link_expires_at?: string | null
          balance_paid_at?: string | null
          balance_payment_url?: string | null
          balance_session_id?: string | null
          balance_total_charged?: number | null
          bar_client_phone_released?: boolean
          bar_client_phone_released_at?: string | null
          bar_customer_contacted?: boolean
          bar_customer_contacted_at?: string | null
          bar_customer_contacted_by?: string | null
          bar_guest_count?: number | null
          bar_internal_notes?: string | null
          bar_package?: string
          bar_package_label?: string | null
          bar_rate_per_guest?: number
          bar_setup?: boolean
          bar_setup_cost?: number
          bar_subtotal?: number
          bar_vendor_assigned_at?: string | null
          bar_vendor_assignment_id?: string | null
          bar_vendor_id?: string | null
          bartender_cost?: number
          bartender_end_time?: string | null
          bartender_start_time?: string | null
          base_rental: number
          beer_wine_service?: boolean
          booking_origin?: Database["public"]["Enums"]["booking_origin"]
          booking_type: Database["public"]["Enums"]["booking_type"]
          cancelled_at?: string | null
          cleaning_fee?: number
          client_notes?: string | null
          company?: string | null
          confirmed_at?: string | null
          contract_version?: string | null
          created_at?: string
          deposit_amount: number
          deposit_fee?: number | null
          deposit_paid_at?: string | null
          deposit_total_charged?: number | null
          discount_amount?: number | null
          discount_code?: string | null
          email: string
          end_time?: string | null
          event_date: string
          event_type: string
          event_type_other?: string | null
          full_name: string
          ghl_appointment_end_at?: string | null
          ghl_appointment_id?: string | null
          ghl_appointment_start_at?: string | null
          ghl_assigned_user_id?: string | null
          ghl_blocked_slot_id?: string | null
          ghl_calendar_id?: string | null
          ghl_contact_id?: string | null
          host_report_step?: string | null
          id?: string
          initials: string
          internal_notes?: Json | null
          ip_address?: unknown
          lead_source?: string | null
          license_back_path?: string | null
          license_front_path?: string | null
          lifecycle_status?: string
          no_staff_needed?: boolean
          number_of_guests: number
          one_hour_report?: string
          optional_services?: number
          package?: Database["public"]["Enums"]["package_type"]
          package_cost?: number
          package_end_time?: string | null
          package_start_time?: string | null
          payment_status?: Database["public"]["Enums"]["payment_status"]
          phone: string
          policy_id: string
          pre_event_ready?: string
          processing_fee_pct?: number | null
          production_survey?: Json | null
          required_staff_roles?: string[]
          reservation_number?: string | null
          series_id?: string | null
          setup_breakdown?: boolean
          signature: string
          signature_date: string
          signer_name: string
          slot_hold_until?: string | null
          source?: string | null
          start_time?: string | null
          status?: Database["public"]["Enums"]["booking_status"]
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
          tablecloth_color?: string | null
          tablecloth_quantity?: number
          tablecloths?: boolean
          taxes_fees?: number
          total_amount: number
          updated_at?: string
          user_agent?: string | null
        }
        Update: {
          ad_consent?: boolean | null
          agree_to_rules?: boolean
          alcohol_served?: boolean
          balance_amount?: number
          balance_fee?: number | null
          balance_link_expires_at?: string | null
          balance_paid_at?: string | null
          balance_payment_url?: string | null
          balance_session_id?: string | null
          balance_total_charged?: number | null
          bar_client_phone_released?: boolean
          bar_client_phone_released_at?: string | null
          bar_customer_contacted?: boolean
          bar_customer_contacted_at?: string | null
          bar_customer_contacted_by?: string | null
          bar_guest_count?: number | null
          bar_internal_notes?: string | null
          bar_package?: string
          bar_package_label?: string | null
          bar_rate_per_guest?: number
          bar_setup?: boolean
          bar_setup_cost?: number
          bar_subtotal?: number
          bar_vendor_assigned_at?: string | null
          bar_vendor_assignment_id?: string | null
          bar_vendor_id?: string | null
          bartender_cost?: number
          bartender_end_time?: string | null
          bartender_start_time?: string | null
          base_rental?: number
          beer_wine_service?: boolean
          booking_origin?: Database["public"]["Enums"]["booking_origin"]
          booking_type?: Database["public"]["Enums"]["booking_type"]
          cancelled_at?: string | null
          cleaning_fee?: number
          client_notes?: string | null
          company?: string | null
          confirmed_at?: string | null
          contract_version?: string | null
          created_at?: string
          deposit_amount?: number
          deposit_fee?: number | null
          deposit_paid_at?: string | null
          deposit_total_charged?: number | null
          discount_amount?: number | null
          discount_code?: string | null
          email?: string
          end_time?: string | null
          event_date?: string
          event_type?: string
          event_type_other?: string | null
          full_name?: string
          ghl_appointment_end_at?: string | null
          ghl_appointment_id?: string | null
          ghl_appointment_start_at?: string | null
          ghl_assigned_user_id?: string | null
          ghl_blocked_slot_id?: string | null
          ghl_calendar_id?: string | null
          ghl_contact_id?: string | null
          host_report_step?: string | null
          id?: string
          initials?: string
          internal_notes?: Json | null
          ip_address?: unknown
          lead_source?: string | null
          license_back_path?: string | null
          license_front_path?: string | null
          lifecycle_status?: string
          no_staff_needed?: boolean
          number_of_guests?: number
          one_hour_report?: string
          optional_services?: number
          package?: Database["public"]["Enums"]["package_type"]
          package_cost?: number
          package_end_time?: string | null
          package_start_time?: string | null
          payment_status?: Database["public"]["Enums"]["payment_status"]
          phone?: string
          policy_id?: string
          pre_event_ready?: string
          processing_fee_pct?: number | null
          production_survey?: Json | null
          required_staff_roles?: string[]
          reservation_number?: string | null
          series_id?: string | null
          setup_breakdown?: boolean
          signature?: string
          signature_date?: string
          signer_name?: string
          slot_hold_until?: string | null
          source?: string | null
          start_time?: string | null
          status?: Database["public"]["Enums"]["booking_status"]
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
          tablecloth_color?: string | null
          tablecloth_quantity?: number
          tablecloths?: boolean
          taxes_fees?: number
          total_amount?: number
          updated_at?: string
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bookings_bar_customer_contacted_by_fkey"
            columns: ["bar_customer_contacted_by"]
            isOneToOne: false
            referencedRelation: "booking_custodial_staff"
            referencedColumns: ["staff_id"]
          },
          {
            foreignKeyName: "bookings_bar_customer_contacted_by_fkey"
            columns: ["bar_customer_contacted_by"]
            isOneToOne: false
            referencedRelation: "staff_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_bar_vendor_assignment_id_fkey"
            columns: ["bar_vendor_assignment_id"]
            isOneToOne: false
            referencedRelation: "booking_staff_assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_bar_vendor_id_fkey"
            columns: ["bar_vendor_id"]
            isOneToOne: false
            referencedRelation: "booking_custodial_staff"
            referencedColumns: ["staff_id"]
          },
          {
            foreignKeyName: "bookings_bar_vendor_id_fkey"
            columns: ["bar_vendor_id"]
            isOneToOne: false
            referencedRelation: "staff_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_policy_id_fkey"
            columns: ["policy_id"]
            isOneToOne: false
            referencedRelation: "booking_policies"
            referencedColumns: ["id"]
          },
        ]
      }
      brand: {
        Row: {
          code: string
          created_at: string
          id: string
          name: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          id?: string
          name?: string | null
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          id?: string
          name?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      brand_prompts: {
        Row: {
          active: boolean
          brand: string
          brand_id: string | null
          channel: string
          created_at: string
          id: number
          notes: string | null
          prompt_text: string
          updated_at: string
          version: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          brand: string
          brand_id?: string | null
          channel?: string
          created_at?: string
          id?: number
          notes?: string | null
          prompt_text: string
          updated_at?: string
          version: string
        }
        Update: {
          active?: boolean
          brand?: string
          brand_id?: string | null
          channel?: string
          created_at?: string
          id?: number
          notes?: string | null
          prompt_text?: string
          updated_at?: string
          version?: string
        }
        Relationships: [
          {
            foreignKeyName: "brand_prompts_brand_id_fkey"
            columns: ["brand_id"]
            isOneToOne: false
            referencedRelation: "brand"
            referencedColumns: ["id"]
          },
        ]
      }
      client_errors: {
        Row: {
          day: string
          fingerprint: string
          first_seen: string
          id: string
          last_seen: string
          message: string
          occurrences: number
          path: string | null
          source: string
          stack: string | null
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          day?: string
          fingerprint: string
          first_seen?: string
          id?: string
          last_seen?: string
          message: string
          occurrences?: number
          path?: string | null
          source: string
          stack?: string | null
          user_agent?: string | null
        }
        Update: {
          day?: string
          fingerprint?: string
          first_seen?: string
          id?: string
          last_seen?: string
          message?: string
          occurrences?: number
          path?: string | null
          source?: string
          stack?: string | null
          user_agent?: string | null
        }
        Relationships: []
      }
      consent_record: {
        Row: {
          action: string
          advertising: boolean
          analytics: boolean
          anonymous_id: string | null
          client_ip: string | null
          created_at: string
          essential: boolean
          id: string
          page_url: string | null
          policy_version: string
          preferences: boolean
          user_agent: string | null
          visitor_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          advertising?: boolean
          analytics?: boolean
          anonymous_id?: string | null
          client_ip?: string | null
          created_at?: string
          essential?: boolean
          id?: string
          page_url?: string | null
          policy_version: string
          preferences?: boolean
          user_agent?: string | null
          visitor_id?: string | null
        }
        Update: {
          action?: string
          advertising?: boolean
          analytics?: boolean
          anonymous_id?: string | null
          client_ip?: string | null
          created_at?: string
          essential?: boolean
          id?: string
          page_url?: string | null
          policy_version?: string
          preferences?: boolean
          user_agent?: string | null
          visitor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "consent_record_visitor_id_fkey"
            columns: ["visitor_id"]
            isOneToOne: false
            referencedRelation: "tracking_visitor"
            referencedColumns: ["id"]
          },
        ]
      }
      coupon_reservations: {
        Row: {
          booking_id: string
          code: string
          reserved_at: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          code: string
          reserved_at?: string
        }
        Update: {
          booking_id?: string
          code?: string
          reserved_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "coupon_reservations_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coupon_reservations_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "coupon_reservations_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      discount_code_attempts: {
        Row: {
          at: string
          id: number
          ip: string
          ok: boolean
        }
        ComputedFields: never
        Insert: {
          at?: string
          id?: number
          ip: string
          ok: boolean
        }
        Update: {
          at?: string
          id?: number
          ip?: string
          ok?: boolean
        }
        Relationships: []
      }
      discount_coupon_audit: {
        Row: {
          action: string
          actor: string | null
          actor_role: string | null
          code: string
          coupon_id: string | null
          created_at: string
          id: string
          new_row: Json | null
          old_row: Json | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor?: string | null
          actor_role?: string | null
          code: string
          coupon_id?: string | null
          created_at?: string
          id?: string
          new_row?: Json | null
          old_row?: Json | null
        }
        Update: {
          action?: string
          actor?: string | null
          actor_role?: string | null
          code?: string
          coupon_id?: string | null
          created_at?: string
          id?: string
          new_row?: Json | null
          old_row?: Json | null
        }
        Relationships: []
      }
      discount_coupons: {
        Row: {
          applies_to: string
          applies_to_daily: boolean | null
          applies_to_hourly: boolean | null
          code: string
          created_at: string | null
          created_by: string | null
          discount_type: Database["public"]["Enums"]["discount_type"]
          discount_value: number
          expires_at: string | null
          id: string
          is_active: boolean | null
          max_uses: number | null
          updated_at: string | null
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          applies_to?: string
          applies_to_daily?: boolean | null
          applies_to_hourly?: boolean | null
          code: string
          created_at?: string | null
          created_by?: string | null
          discount_type: Database["public"]["Enums"]["discount_type"]
          discount_value: number
          expires_at?: string | null
          id?: string
          is_active?: boolean | null
          max_uses?: number | null
          updated_at?: string | null
          updated_by?: string | null
        }
        Update: {
          applies_to?: string
          applies_to_daily?: boolean | null
          applies_to_hourly?: boolean | null
          code?: string
          created_at?: string | null
          created_by?: string | null
          discount_type?: Database["public"]["Enums"]["discount_type"]
          discount_value?: number
          expires_at?: string | null
          id?: string
          is_active?: boolean | null
          max_uses?: number | null
          updated_at?: string | null
          updated_by?: string | null
        }
        Relationships: []
      }
      driver_license_uploads: {
        Row: {
          attached_at: string | null
          booking_id: string | null
          created_at: string
          deleting_at: string | null
          path: string
          retain_until: string | null
          side: string
        }
        ComputedFields: never
        Insert: {
          attached_at?: string | null
          booking_id?: string | null
          created_at?: string
          deleting_at?: string | null
          path: string
          retain_until?: string | null
          side: string
        }
        Update: {
          attached_at?: string | null
          booking_id?: string | null
          created_at?: string
          deleting_at?: string | null
          path?: string
          retain_until?: string | null
          side?: string
        }
        Relationships: [
          {
            foreignKeyName: "driver_license_uploads_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "driver_license_uploads_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "driver_license_uploads_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      ghl_calendar_sync_config: {
        Row: {
          function_url: string
          id: number
          secret: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          function_url: string
          id?: number
          secret?: string | null
          updated_at?: string | null
        }
        Update: {
          function_url?: string
          id?: number
          secret?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      gmail_draft_log: {
        Row: {
          audience: string | null
          brand_code: string
          created_at: string
          decision: string
          draft_body: string | null
          draft_id: string | null
          draft_message_id: string | null
          error_detail: string | null
          event_id: string | null
          from_email: string | null
          gmail_message_id: string
          gmail_thread_id: string | null
          id: string
          input_tokens: number | null
          model: string | null
          output_tokens: number | null
          prompt_version: string | null
          reasoning: string | null
          score: number | null
          skip_reason: string | null
          snippet: string | null
          subject: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          audience?: string | null
          brand_code: string
          created_at?: string
          decision?: string
          draft_body?: string | null
          draft_id?: string | null
          draft_message_id?: string | null
          error_detail?: string | null
          event_id?: string | null
          from_email?: string | null
          gmail_message_id: string
          gmail_thread_id?: string | null
          id?: string
          input_tokens?: number | null
          model?: string | null
          output_tokens?: number | null
          prompt_version?: string | null
          reasoning?: string | null
          score?: number | null
          skip_reason?: string | null
          snippet?: string | null
          subject?: string | null
          updated_at?: string
        }
        Update: {
          audience?: string | null
          brand_code?: string
          created_at?: string
          decision?: string
          draft_body?: string | null
          draft_id?: string | null
          draft_message_id?: string | null
          error_detail?: string | null
          event_id?: string | null
          from_email?: string | null
          gmail_message_id?: string
          gmail_thread_id?: string | null
          id?: string
          input_tokens?: number | null
          model?: string | null
          output_tokens?: number | null
          prompt_version?: string | null
          reasoning?: string | null
          score?: number | null
          skip_reason?: string | null
          snippet?: string | null
          subject?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      guest_message_sends: {
        Row: {
          booking_id: string
          kind: string
          metadata: NonNullable<Json>
          sent_at: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          kind: string
          metadata?: NonNullable<Json>
          sent_at?: string
        }
        Update: {
          booking_id?: string
          kind?: string
          metadata?: NonNullable<Json>
          sent_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "guest_message_sends_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guest_message_sends_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "guest_message_sends_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      guest_report_submissions: {
        Row: {
          booking_id: string
          created_at: string
          host_report_id: string | null
          low_rating_alert_sent_at: string | null
          review_comment: string | null
          review_rating: number | null
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          created_at?: string
          host_report_id?: string | null
          low_rating_alert_sent_at?: string | null
          review_comment?: string | null
          review_rating?: number | null
        }
        Update: {
          booking_id?: string
          created_at?: string
          host_report_id?: string | null
          low_rating_alert_sent_at?: string | null
          review_comment?: string | null
          review_rating?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "guest_report_submissions_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guest_report_submissions_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "guest_report_submissions_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      health_check_alert_claims: {
        Row: {
          alert_date: string
          created_at: string
          critical_count: number | null
          high_count: number | null
          issues_count: number | null
          total_problems: number | null
        }
        ComputedFields: never
        Insert: {
          alert_date: string
          created_at?: string
          critical_count?: number | null
          high_count?: number | null
          issues_count?: number | null
          total_problems?: number | null
        }
        Update: {
          alert_date?: string
          created_at?: string
          critical_count?: number | null
          high_count?: number | null
          issues_count?: number | null
          total_problems?: number | null
        }
        Relationships: []
      }
      inventory_locations: {
        Row: {
          created_at: string
          id: string
          name: string
          slug: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          slug: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          slug?: string
          updated_at?: string
        }
        Relationships: []
      }
      inventory_products: {
        Row: {
          created_at: string
          default_min_level: number
          id: string
          is_active: boolean
          name: string
          unit: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          default_min_level?: number
          id?: string
          is_active?: boolean
          name: string
          unit?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          default_min_level?: number
          id?: string
          is_active?: boolean
          name?: string
          unit?: string
          updated_at?: string
        }
        Relationships: []
      }
      inventory_stock: {
        Row: {
          current_level: number
          id: string
          location_id: string
          min_level: number | null
          notes: string | null
          photo_url: string | null
          product_id: string
          shelf_label: string | null
          status: string
          updated_at: string
          updated_by_user_id: string | null
        }
        ComputedFields: never
        Insert: {
          current_level?: number
          id?: string
          location_id: string
          min_level?: number | null
          notes?: string | null
          photo_url?: string | null
          product_id: string
          shelf_label?: string | null
          status?: string
          updated_at?: string
          updated_by_user_id?: string | null
        }
        Update: {
          current_level?: number
          id?: string
          location_id?: string
          min_level?: number | null
          notes?: string | null
          photo_url?: string | null
          product_id?: string
          shelf_label?: string | null
          status?: string
          updated_at?: string
          updated_by_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_stock_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "inventory_locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_stock_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "inventory_products"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          ach_failed_at: string | null
          ach_failure_reason: string | null
          ach_processing_at: string | null
          admin_action_claimed_at: string | null
          agreed_card_fee_pct: number | null
          amount: number
          card_fee_pct: number | null
          cc_emails: string[]
          created_at: string
          created_by: string | null
          customer_email: string
          customer_name: string | null
          description: string | null
          discount_amount: number
          discount_type: string | null
          discount_value: number | null
          email_sent_at: string | null
          id: string
          invoice_number: string
          is_recurring: boolean
          lease_tenant_id: string | null
          line_items: Json | null
          paid_at: string | null
          paid_offline_method: string | null
          paid_offline_reference: string | null
          paid_via: string | null
          payment_method_mode: string
          payment_status: string
          payment_url: string | null
          processing_fee: number | null
          processing_fee_pct: number | null
          receipt_error: string | null
          receipt_sent_at: string | null
          recurring_active: boolean
          recurring_day_of_month: number | null
          recurring_interval_days: number | null
          recurring_last_error: string | null
          recurring_last_error_at: string | null
          recurring_last_sent_at: string | null
          recurring_next_send_at: string | null
          recurring_parent_id: string | null
          recurring_period: string | null
          recurring_send_claimed_at: string | null
          recurring_template_only: boolean
          rent_month: string | null
          series_id: string | null
          stripe_payment_intent_id: string | null
          stripe_session_id: string | null
          subtotal: number | null
          title: string
          total_charged: number | null
          updated_at: string
          void_reason: string | null
          voided_at: string | null
          voided_by: string | null
        }
        ComputedFields: never
        Insert: {
          ach_failed_at?: string | null
          ach_failure_reason?: string | null
          ach_processing_at?: string | null
          admin_action_claimed_at?: string | null
          agreed_card_fee_pct?: number | null
          amount: number
          card_fee_pct?: number | null
          cc_emails?: string[]
          created_at?: string
          created_by?: string | null
          customer_email: string
          customer_name?: string | null
          description?: string | null
          discount_amount?: number
          discount_type?: string | null
          discount_value?: number | null
          email_sent_at?: string | null
          id?: string
          invoice_number?: string
          is_recurring?: boolean
          lease_tenant_id?: string | null
          line_items?: Json | null
          paid_at?: string | null
          paid_offline_method?: string | null
          paid_offline_reference?: string | null
          paid_via?: string | null
          payment_method_mode?: string
          payment_status?: string
          payment_url?: string | null
          processing_fee?: number | null
          processing_fee_pct?: number | null
          receipt_error?: string | null
          receipt_sent_at?: string | null
          recurring_active?: boolean
          recurring_day_of_month?: number | null
          recurring_interval_days?: number | null
          recurring_last_error?: string | null
          recurring_last_error_at?: string | null
          recurring_last_sent_at?: string | null
          recurring_next_send_at?: string | null
          recurring_parent_id?: string | null
          recurring_period?: string | null
          recurring_send_claimed_at?: string | null
          recurring_template_only?: boolean
          rent_month?: string | null
          series_id?: string | null
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
          subtotal?: number | null
          title: string
          total_charged?: number | null
          updated_at?: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Update: {
          ach_failed_at?: string | null
          ach_failure_reason?: string | null
          ach_processing_at?: string | null
          admin_action_claimed_at?: string | null
          agreed_card_fee_pct?: number | null
          amount?: number
          card_fee_pct?: number | null
          cc_emails?: string[]
          created_at?: string
          created_by?: string | null
          customer_email?: string
          customer_name?: string | null
          description?: string | null
          discount_amount?: number
          discount_type?: string | null
          discount_value?: number | null
          email_sent_at?: string | null
          id?: string
          invoice_number?: string
          is_recurring?: boolean
          lease_tenant_id?: string | null
          line_items?: Json | null
          paid_at?: string | null
          paid_offline_method?: string | null
          paid_offline_reference?: string | null
          paid_via?: string | null
          payment_method_mode?: string
          payment_status?: string
          payment_url?: string | null
          processing_fee?: number | null
          processing_fee_pct?: number | null
          receipt_error?: string | null
          receipt_sent_at?: string | null
          recurring_active?: boolean
          recurring_day_of_month?: number | null
          recurring_interval_days?: number | null
          recurring_last_error?: string | null
          recurring_last_error_at?: string | null
          recurring_last_sent_at?: string | null
          recurring_next_send_at?: string | null
          recurring_parent_id?: string | null
          recurring_period?: string | null
          recurring_send_claimed_at?: string | null
          recurring_template_only?: boolean
          rent_month?: string | null
          series_id?: string | null
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
          subtotal?: number | null
          title?: string
          total_charged?: number | null
          updated_at?: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoices_lease_tenant_id_fkey"
            columns: ["lease_tenant_id"]
            isOneToOne: false
            referencedRelation: "lease_tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_recurring_parent_id_fkey"
            columns: ["recurring_parent_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      lease_charges: {
        Row: {
          allowance: boolean
          amount: number | null
          charge_date: string
          charge_type: string
          created_at: string
          description: string
          hours_request_id: string | null
          id: string
          invoice_id: string | null
          lease_id: string | null
          notes: string | null
          quantity: number
          session_id: string | null
          social_request_id: string | null
          status: string
          tenant_id: string
          unit_amount: number
        }
        ComputedFields: never
        Insert: {
          allowance?: boolean
          amount?: never
          charge_date?: string
          charge_type: string
          created_at?: string
          description: string
          hours_request_id?: string | null
          id?: string
          invoice_id?: string | null
          lease_id?: string | null
          notes?: string | null
          quantity?: number
          session_id?: string | null
          social_request_id?: string | null
          status?: string
          tenant_id: string
          unit_amount: number
        }
        Update: {
          allowance?: boolean
          amount?: never
          charge_date?: string
          charge_type?: string
          created_at?: string
          description?: string
          hours_request_id?: string | null
          id?: string
          invoice_id?: string | null
          lease_id?: string | null
          notes?: string | null
          quantity?: number
          session_id?: string | null
          social_request_id?: string | null
          status?: string
          tenant_id?: string
          unit_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "lease_charges_hours_request_id_fkey"
            columns: ["hours_request_id"]
            isOneToOne: false
            referencedRelation: "lease_hours_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_charges_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_charges_lease_id_fkey"
            columns: ["lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_charges_social_request_id_fkey"
            columns: ["social_request_id"]
            isOneToOne: false
            referencedRelation: "lease_social_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_charges_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "lease_tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      lease_contacts: {
        Row: {
          created_at: string
          email: string | null
          id: string
          name: string
          notes: string | null
          phone: string | null
          receives_invoices: boolean
          role: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string | null
          id?: string
          name: string
          notes?: string | null
          phone?: string | null
          receives_invoices?: boolean
          role?: string | null
          tenant_id: string
        }
        Update: {
          created_at?: string
          email?: string | null
          id?: string
          name?: string
          notes?: string | null
          phone?: string | null
          receives_invoices?: boolean
          role?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lease_contacts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "lease_tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      lease_documents: {
        Row: {
          content_type: string | null
          doc_type: string
          file_name: string
          id: string
          is_signed: boolean
          lease_id: string | null
          notes: string | null
          size_bytes: number | null
          storage_path: string
          tenant_id: string
          uploaded_at: string
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          content_type?: string | null
          doc_type?: string
          file_name: string
          id?: string
          is_signed?: boolean
          lease_id?: string | null
          notes?: string | null
          size_bytes?: number | null
          storage_path: string
          tenant_id: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Update: {
          content_type?: string | null
          doc_type?: string
          file_name?: string
          id?: string
          is_signed?: boolean
          lease_id?: string | null
          notes?: string | null
          size_bytes?: number | null
          storage_path?: string
          tenant_id?: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lease_documents_lease_id_fkey"
            columns: ["lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_documents_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "lease_tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      lease_hours_requests: {
        Row: {
          cancel_request_note: string | null
          cancel_requested_at: string | null
          contact_name: string
          contact_phone: string | null
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_email_sent_at: string | null
          decision_note: string | null
          edited_at: string | null
          edited_by: string | null
          end_date: string
          end_time: string | null
          ends_next_day: boolean
          id: string
          kind: string
          lease_id: string | null
          link_id: string | null
          outside_calendars: string | null
          portal_session_id: string | null
          reason: string | null
          released_blocks: NonNullable<Json>
          short_notice: boolean
          start_date: string
          start_time: string | null
          status: string
          tenant_id: string
          withdrawn_at: string | null
        }
        ComputedFields: never
        Insert: {
          cancel_request_note?: string | null
          cancel_requested_at?: string | null
          contact_name: string
          contact_phone?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_email_sent_at?: string | null
          decision_note?: string | null
          edited_at?: string | null
          edited_by?: string | null
          end_date: string
          end_time?: string | null
          ends_next_day?: boolean
          id?: string
          kind: string
          lease_id?: string | null
          link_id?: string | null
          outside_calendars?: string | null
          portal_session_id?: string | null
          reason?: string | null
          released_blocks?: NonNullable<Json>
          short_notice?: boolean
          start_date: string
          start_time?: string | null
          status?: string
          tenant_id: string
          withdrawn_at?: string | null
        }
        Update: {
          cancel_request_note?: string | null
          cancel_requested_at?: string | null
          contact_name?: string
          contact_phone?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_email_sent_at?: string | null
          decision_note?: string | null
          edited_at?: string | null
          edited_by?: string | null
          end_date?: string
          end_time?: string | null
          ends_next_day?: boolean
          id?: string
          kind?: string
          lease_id?: string | null
          link_id?: string | null
          outside_calendars?: string | null
          portal_session_id?: string | null
          reason?: string | null
          released_blocks?: NonNullable<Json>
          short_notice?: boolean
          start_date?: string
          start_time?: string | null
          status?: string
          tenant_id?: string
          withdrawn_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lease_hours_requests_lease_id_fkey"
            columns: ["lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_hours_requests_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: false
            referencedRelation: "lease_social_links"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_hours_requests_portal_session_id_fkey"
            columns: ["portal_session_id"]
            isOneToOne: false
            referencedRelation: "lease_portal_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_hours_requests_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "lease_tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      lease_open_items: {
        Row: {
          completed_at: string | null
          created_at: string
          due_date: string | null
          id: string
          notes: string | null
          owner: string | null
          status: string
          tenant_id: string
          title: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          due_date?: string | null
          id?: string
          notes?: string | null
          owner?: string | null
          status?: string
          tenant_id: string
          title: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          due_date?: string | null
          id?: string
          notes?: string | null
          owner?: string | null
          status?: string
          tenant_id?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "lease_open_items_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "lease_tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      lease_portal_codes: {
        Row: {
          attempts: number
          code_hash: string
          contact_id: string
          created_at: string
          expires_at: string
          id: string
          used_at: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          code_hash: string
          contact_id: string
          created_at?: string
          expires_at: string
          id?: string
          used_at?: string | null
        }
        Update: {
          attempts?: number
          code_hash?: string
          contact_id?: string
          created_at?: string
          expires_at?: string
          id?: string
          used_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lease_portal_codes_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "lease_contacts"
            referencedColumns: ["id"]
          },
        ]
      }
      lease_portal_sessions: {
        Row: {
          contact_id: string | null
          created_at: string
          created_by: string | null
          expires_at: string
          id: string
          last_seen_at: string | null
          preview: boolean
          revoked_at: string | null
          tenant_id: string
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          expires_at: string
          id?: string
          last_seen_at?: string | null
          preview?: boolean
          revoked_at?: string | null
          tenant_id: string
          token_hash: string
        }
        Update: {
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          expires_at?: string
          id?: string
          last_seen_at?: string | null
          preview?: boolean
          revoked_at?: string | null
          tenant_id?: string
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "lease_portal_sessions_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "lease_contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_portal_sessions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "lease_tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      lease_request_copy: {
        Row: {
          key: string
          lang: string
          updated_at: string
          updated_by: string | null
          value: string
        }
        ComputedFields: never
        Insert: {
          key: string
          lang: string
          updated_at?: string
          updated_by?: string | null
          value: string
        }
        Update: {
          key?: string
          lang?: string
          updated_at?: string
          updated_by?: string | null
          value?: string
        }
        Relationships: []
      }
      lease_signers: {
        Row: {
          created_at: string
          email: string | null
          id: string
          lease_id: string
          name: string
          notes: string | null
          party: string
          role: string | null
          sign_link: string | null
          signed_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string | null
          id?: string
          lease_id: string
          name: string
          notes?: string | null
          party?: string
          role?: string | null
          sign_link?: string | null
          signed_at?: string | null
        }
        Update: {
          created_at?: string
          email?: string | null
          id?: string
          lease_id?: string
          name?: string
          notes?: string | null
          party?: string
          role?: string | null
          sign_link?: string | null
          signed_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lease_signers_lease_id_fkey"
            columns: ["lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["id"]
          },
        ]
      }
      lease_social_links: {
        Row: {
          active: boolean
          created_at: string
          created_by: string | null
          id: string
          revoked_at: string | null
          tenant_id: string | null
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          id?: string
          revoked_at?: string | null
          tenant_id?: string | null
          token_hash: string
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          id?: string
          revoked_at?: string | null
          tenant_id?: string | null
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "lease_social_links_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "lease_tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      lease_social_requests: {
        Row: {
          cancel_request_note: string | null
          cancel_requested_at: string | null
          contact_name: string
          contact_phone: string | null
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_email_sent_at: string | null
          decision_note: string | null
          edited_at: string | null
          edited_by: string | null
          end_time: string
          ends_next_day: boolean
          event_date: string
          event_name: string
          expected_guests: number | null
          id: string
          lease_id: string | null
          link_id: string | null
          notes: string | null
          outside_calendars: string | null
          portal_session_id: string | null
          short_notice: boolean
          start_time: string
          status: string
          tenant_id: string
          withdrawn_at: string | null
        }
        ComputedFields: never
        Insert: {
          cancel_request_note?: string | null
          cancel_requested_at?: string | null
          contact_name: string
          contact_phone?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_email_sent_at?: string | null
          decision_note?: string | null
          edited_at?: string | null
          edited_by?: string | null
          end_time: string
          ends_next_day?: boolean
          event_date: string
          event_name: string
          expected_guests?: number | null
          id?: string
          lease_id?: string | null
          link_id?: string | null
          notes?: string | null
          outside_calendars?: string | null
          portal_session_id?: string | null
          short_notice?: boolean
          start_time: string
          status?: string
          tenant_id: string
          withdrawn_at?: string | null
        }
        Update: {
          cancel_request_note?: string | null
          cancel_requested_at?: string | null
          contact_name?: string
          contact_phone?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_email_sent_at?: string | null
          decision_note?: string | null
          edited_at?: string | null
          edited_by?: string | null
          end_time?: string
          ends_next_day?: boolean
          event_date?: string
          event_name?: string
          expected_guests?: number | null
          id?: string
          lease_id?: string | null
          link_id?: string | null
          notes?: string | null
          outside_calendars?: string | null
          portal_session_id?: string | null
          short_notice?: boolean
          start_time?: string
          status?: string
          tenant_id?: string
          withdrawn_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lease_social_requests_lease_id_fkey"
            columns: ["lease_id"]
            isOneToOne: false
            referencedRelation: "leases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_social_requests_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: false
            referencedRelation: "lease_social_links"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_social_requests_portal_session_id_fkey"
            columns: ["portal_session_id"]
            isOneToOne: false
            referencedRelation: "lease_portal_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lease_social_requests_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "lease_tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      lease_tenants: {
        Row: {
          address: string | null
          agreed_card_fee_pct: number | null
          allows_socials: boolean
          created_at: string
          dba: string | null
          ends_by_midnight: boolean
          entity_number: string | null
          id: string
          legal_name: string
          notes: string | null
          rent_billed_through: string | null
          rent_invoice_id: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          agreed_card_fee_pct?: number | null
          allows_socials?: boolean
          created_at?: string
          dba?: string | null
          ends_by_midnight?: boolean
          entity_number?: string | null
          id?: string
          legal_name: string
          notes?: string | null
          rent_billed_through?: string | null
          rent_invoice_id?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          agreed_card_fee_pct?: number | null
          allows_socials?: boolean
          created_at?: string
          dba?: string | null
          ends_by_midnight?: boolean
          entity_number?: string | null
          id?: string
          legal_name?: string
          notes?: string | null
          rent_billed_through?: string | null
          rent_invoice_id?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "lease_tenants_rent_invoice_id_fkey"
            columns: ["rent_invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      leases: {
        Row: {
          cleaning_minimum: number | null
          created_at: string
          deposit_amount: number | null
          deposit_held: number
          event_price: number | null
          extra_hour_rate: number | null
          extra_hour_rate_unapproved: number | null
          id: string
          included_extra_hours: number | null
          insurance_expires_at: string | null
          insurance_received_at: string | null
          insurance_required: string | null
          monthly_rent: number | null
          rent_auto_invoice: boolean
          rent_due_day: number | null
          rent_send_day: number | null
          rent_waived_months: string[]
          schedule: string | null
          status: string
          tenant_id: string
          term_end: string | null
          term_start: string | null
          terms_notes: string | null
          title: string
          updated_at: string
          weekend_social_fee: number | null
        }
        ComputedFields: never
        Insert: {
          cleaning_minimum?: number | null
          created_at?: string
          deposit_amount?: number | null
          deposit_held?: number
          event_price?: number | null
          extra_hour_rate?: number | null
          extra_hour_rate_unapproved?: number | null
          id?: string
          included_extra_hours?: number | null
          insurance_expires_at?: string | null
          insurance_received_at?: string | null
          insurance_required?: string | null
          monthly_rent?: number | null
          rent_auto_invoice?: boolean
          rent_due_day?: number | null
          rent_send_day?: number | null
          rent_waived_months?: string[]
          schedule?: string | null
          status?: string
          tenant_id: string
          term_end?: string | null
          term_start?: string | null
          terms_notes?: string | null
          title: string
          updated_at?: string
          weekend_social_fee?: number | null
        }
        Update: {
          cleaning_minimum?: number | null
          created_at?: string
          deposit_amount?: number | null
          deposit_held?: number
          event_price?: number | null
          extra_hour_rate?: number | null
          extra_hour_rate_unapproved?: number | null
          id?: string
          included_extra_hours?: number | null
          insurance_expires_at?: string | null
          insurance_received_at?: string | null
          insurance_required?: string | null
          monthly_rent?: number | null
          rent_auto_invoice?: boolean
          rent_due_day?: number | null
          rent_send_day?: number | null
          rent_waived_months?: string[]
          schedule?: string | null
          status?: string
          tenant_id?: string
          term_end?: string | null
          term_start?: string | null
          terms_notes?: string | null
          title?: string
          updated_at?: string
          weekend_social_fee?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "leases_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "lease_tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      license_upload_attempts: {
        Row: {
          created_at: string
          id: number
          ip: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: number
          ip: string
        }
        Update: {
          created_at?: string
          id?: number
          ip?: string
        }
        Relationships: []
      }
      maintenance_tickets: {
        Row: {
          booking_id: string | null
          created_at: string
          description: string | null
          id: string
          issue_type: string | null
          priority: string
          reported_by_role: string | null
          resolved_at: string | null
          source_report_id: string | null
          status: string
          title: string
          updated_at: string
          venue_area: string | null
        }
        ComputedFields: never
        Insert: {
          booking_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          issue_type?: string | null
          priority?: string
          reported_by_role?: string | null
          resolved_at?: string | null
          source_report_id?: string | null
          status?: string
          title: string
          updated_at?: string
          venue_area?: string | null
        }
        Update: {
          booking_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          issue_type?: string | null
          priority?: string
          reported_by_role?: string | null
          resolved_at?: string | null
          source_report_id?: string | null
          status?: string
          title?: string
          updated_at?: string
          venue_area?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "maintenance_tickets_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "maintenance_tickets_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "maintenance_tickets_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      meta_event_delivery: {
        Row: {
          attempts: number
          booking_id: string | null
          channel: string
          created_at: string
          currency: string | null
          error: string | null
          event_name: string
          event_time: string | null
          id: string
          lead_id: string | null
          meta_event_id: string
          request: Json | null
          response: Json | null
          status: string
          test_event_code: string | null
          updated_at: string
          value: number | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          booking_id?: string | null
          channel?: string
          created_at?: string
          currency?: string | null
          error?: string | null
          event_name: string
          event_time?: string | null
          id?: string
          lead_id?: string | null
          meta_event_id: string
          request?: Json | null
          response?: Json | null
          status?: string
          test_event_code?: string | null
          updated_at?: string
          value?: number | null
        }
        Update: {
          attempts?: number
          booking_id?: string | null
          channel?: string
          created_at?: string
          currency?: string | null
          error?: string | null
          event_name?: string
          event_time?: string | null
          id?: string
          lead_id?: string | null
          meta_event_id?: string
          request?: Json | null
          response?: Json | null
          status?: string
          test_event_code?: string | null
          updated_at?: string
          value?: number | null
        }
        Relationships: []
      }
      peerspace_bookings: {
        Row: {
          activity: string
          booked_at: string
          booking_id: string | null
          booking_message_id: string
          cancelled_at: string | null
          contact_email: string | null
          contact_phone: string | null
          created_at: string
          end_time: string
          event_date: string
          first_name: string
          guest_name: string
          guest_replied_at: string | null
          guests: number | null
          id: string
          last_alert_at: string | null
          last_alert_reason: string | null
          name_key: string
          payout: number | null
          ps01_claimed_at: string | null
          ps01_sent_at: string | null
          ps02_claimed_at: string | null
          ps02_sent_at: string | null
          ps03_claimed_at: string | null
          ps03_sent_at: string | null
          reply_to: string
          send_attempts: number
          start_time: string
        }
        ComputedFields: never
        Insert: {
          activity: string
          booked_at: string
          booking_id?: string | null
          booking_message_id: string
          cancelled_at?: string | null
          contact_email?: string | null
          contact_phone?: string | null
          created_at?: string
          end_time: string
          event_date: string
          first_name: string
          guest_name: string
          guest_replied_at?: string | null
          guests?: number | null
          id?: string
          last_alert_at?: string | null
          last_alert_reason?: string | null
          name_key: string
          payout?: number | null
          ps01_claimed_at?: string | null
          ps01_sent_at?: string | null
          ps02_claimed_at?: string | null
          ps02_sent_at?: string | null
          ps03_claimed_at?: string | null
          ps03_sent_at?: string | null
          reply_to: string
          send_attempts?: number
          start_time: string
        }
        Update: {
          activity?: string
          booked_at?: string
          booking_id?: string | null
          booking_message_id?: string
          cancelled_at?: string | null
          contact_email?: string | null
          contact_phone?: string | null
          created_at?: string
          end_time?: string
          event_date?: string
          first_name?: string
          guest_name?: string
          guest_replied_at?: string | null
          guests?: number | null
          id?: string
          last_alert_at?: string | null
          last_alert_reason?: string | null
          name_key?: string
          payout?: number | null
          ps01_claimed_at?: string | null
          ps01_sent_at?: string | null
          ps02_claimed_at?: string | null
          ps02_sent_at?: string | null
          ps03_claimed_at?: string | null
          ps03_sent_at?: string | null
          reply_to?: string
          send_attempts?: number
          start_time?: string
        }
        Relationships: [
          {
            foreignKeyName: "peerspace_bookings_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "peerspace_bookings_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "peerspace_bookings_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      peerspace_emails: {
        Row: {
          attempts: number
          claimed_at: string
          detail: string | null
          done_at: string | null
          kind: string
          message_id: string
          status: string
          subject: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          claimed_at?: string
          detail?: string | null
          done_at?: string | null
          kind: string
          message_id: string
          status?: string
          subject?: string | null
        }
        Update: {
          attempts?: number
          claimed_at?: string
          detail?: string | null
          done_at?: string | null
          kind?: string
          message_id?: string
          status?: string
          subject?: string | null
        }
        Relationships: []
      }
      popup_leads: {
        Row: {
          consent_given: boolean
          consent_text: string | null
          coupon_code: string | null
          created_at: string | null
          email: string
          email_1_sent_at: string | null
          email_2_sent_at: string | null
          email_3_sent_at: string | null
          event_type: string | null
          full_name: string
          id: string
          is_converted: boolean | null
          lead_source: string | null
          phone: string | null
          preferred_event_date: string | null
          unsubscribe_token: string
          unsubscribed_at: string | null
        }
        ComputedFields: never
        Insert: {
          consent_given?: boolean
          consent_text?: string | null
          coupon_code?: string | null
          created_at?: string | null
          email: string
          email_1_sent_at?: string | null
          email_2_sent_at?: string | null
          email_3_sent_at?: string | null
          event_type?: string | null
          full_name: string
          id?: string
          is_converted?: boolean | null
          lead_source?: string | null
          phone?: string | null
          preferred_event_date?: string | null
          unsubscribe_token?: string
          unsubscribed_at?: string | null
        }
        Update: {
          consent_given?: boolean
          consent_text?: string | null
          coupon_code?: string | null
          created_at?: string | null
          email?: string
          email_1_sent_at?: string | null
          email_2_sent_at?: string | null
          email_3_sent_at?: string | null
          event_type?: string | null
          full_name?: string
          id?: string
          is_converted?: boolean | null
          lead_source?: string | null
          phone?: string | null
          preferred_event_date?: string | null
          unsubscribe_token?: string
          unsubscribed_at?: string | null
        }
        Relationships: []
      }
      production_media: {
        Row: {
          booking_id: string
          content_type: string
          created_at: string
          file_name: string
          id: string
          path: string
          size_bytes: number
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          content_type: string
          created_at?: string
          file_name: string
          id?: string
          path: string
          size_bytes: number
        }
        Update: {
          booking_id?: string
          content_type?: string
          created_at?: string
          file_name?: string
          id?: string
          path?: string
          size_bytes?: number
        }
        Relationships: [
          {
            foreignKeyName: "production_media_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_media_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "production_media_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      production_schedules: {
        Row: {
          access_token: string
          audio_needed: boolean | null
          booking_id: string
          contact_phone: string | null
          created_at: string
          general_notes: string | null
          items: NonNullable<Json>
          lighting_notes: string | null
          lighting_preset: string | null
          media_purged_at: string | null
          media_purged_bytes: number
          media_purged_count: number
          request_last_sent_at: string | null
          request_send_count: number
          status: string
          submitted_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_token?: string
          audio_needed?: boolean | null
          booking_id: string
          contact_phone?: string | null
          created_at?: string
          general_notes?: string | null
          items?: NonNullable<Json>
          lighting_notes?: string | null
          lighting_preset?: string | null
          media_purged_at?: string | null
          media_purged_bytes?: number
          media_purged_count?: number
          request_last_sent_at?: string | null
          request_send_count?: number
          status?: string
          submitted_at?: string | null
          updated_at?: string
        }
        Update: {
          access_token?: string
          audio_needed?: boolean | null
          booking_id?: string
          contact_phone?: string | null
          created_at?: string
          general_notes?: string | null
          items?: NonNullable<Json>
          lighting_notes?: string | null
          lighting_preset?: string | null
          media_purged_at?: string | null
          media_purged_bytes?: number
          media_purged_count?: number
          request_last_sent_at?: string | null
          request_send_count?: number
          status?: string
          submitted_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "production_schedules_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_schedules_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "production_schedules_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          email: string
          full_name: string | null
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          full_name?: string | null
          id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string
          full_name?: string | null
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      public_rate_slots: {
        Row: {
          bucket: string
          created_at: string
          id: number
          ip: string
        }
        ComputedFields: never
        Insert: {
          bucket: string
          created_at?: string
          id?: number
          ip: string
        }
        Update: {
          bucket?: string
          created_at?: string
          id?: number
          ip?: string
        }
        Relationships: []
      }
      push_device: {
        Row: {
          active: boolean
          app_id: string
          created_at: string
          deactivated_reason: string | null
          environment: string
          id: string
          last_seen_at: string
          platform: string
          push_token: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          app_id: string
          created_at?: string
          deactivated_reason?: string | null
          environment: string
          id?: string
          last_seen_at?: string
          platform: string
          push_token: string
          updated_at?: string
          user_id: string
        }
        Update: {
          active?: boolean
          app_id?: string
          created_at?: string
          deactivated_reason?: string | null
          environment?: string
          id?: string
          last_seen_at?: string
          platform?: string
          push_token?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      push_outbox: {
        Row: {
          attempts: number
          body: string
          claimed_at: string | null
          created_at: string
          dedupe_key: string
          delivered_device_ids: string[]
          devices_attempted: number
          devices_ok: number
          id: string
          kind: string
          last_error: string | null
          path: string
          sent_at: string | null
          status: string
          title: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          body: string
          claimed_at?: string | null
          created_at?: string
          dedupe_key: string
          delivered_device_ids?: string[]
          devices_attempted?: number
          devices_ok?: number
          id?: string
          kind: string
          last_error?: string | null
          path: string
          sent_at?: string | null
          status?: string
          title: string
          user_id: string
        }
        Update: {
          attempts?: number
          body?: string
          claimed_at?: string | null
          created_at?: string
          dedupe_key?: string
          delivered_device_ids?: string[]
          devices_attempted?: number
          devices_ok?: number
          id?: string
          kind?: string
          last_error?: string | null
          path?: string
          sent_at?: string | null
          status?: string
          title?: string
          user_id?: string
        }
        Relationships: []
      }
      recurring_access_codes: {
        Row: {
          created_at: string
          email: string | null
          expires_on: string | null
          holder_name: string
          id: string
          notes: string | null
          reservation_number: string
          status: string
          updated_at: string
          updated_by: string | null
          valid_from: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string | null
          expires_on?: string | null
          holder_name: string
          id?: string
          notes?: string | null
          reservation_number: string
          status?: string
          updated_at?: string
          updated_by?: string | null
          valid_from?: string
        }
        Update: {
          created_at?: string
          email?: string | null
          expires_on?: string | null
          holder_name?: string
          id?: string
          notes?: string | null
          reservation_number?: string
          status?: string
          updated_at?: string
          updated_by?: string | null
          valid_from?: string
        }
        Relationships: []
      }
      scheduled_jobs: {
        Row: {
          attempts: number
          booking_id: string
          completed_at: string | null
          created_at: string
          id: string
          job_type: string
          last_error: string | null
          run_at: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          booking_id: string
          completed_at?: string | null
          created_at?: string
          id?: string
          job_type: string
          last_error?: string | null
          run_at: string
          status?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          booking_id?: string
          completed_at?: string | null
          created_at?: string
          id?: string
          job_type?: string
          last_error?: string | null
          run_at?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "scheduled_jobs_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scheduled_jobs_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "scheduled_jobs_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      sms_draft_log: {
        Row: {
          brand: string
          brand_id: string | null
          cancelled_at: string | null
          cancelled_reason: string | null
          channel: string
          contact_context: Json | null
          contact_id: string | null
          conversation_id: string
          created_at: string
          decision: string
          draft_message: string | null
          error_detail: string | null
          ghl_draft_id: string | null
          ghl_location_id: string
          id: number
          inbound_message: string
          inbound_message_id: string
          input_tokens: number | null
          model: string | null
          output_tokens: number | null
          prompt_version: string | null
          reasoning: string | null
          scheduled_for: string | null
          scheduled_message_id: string | null
          score: number | null
        }
        ComputedFields: never
        Insert: {
          brand: string
          brand_id?: string | null
          cancelled_at?: string | null
          cancelled_reason?: string | null
          channel?: string
          contact_context?: Json | null
          contact_id?: string | null
          conversation_id: string
          created_at?: string
          decision: string
          draft_message?: string | null
          error_detail?: string | null
          ghl_draft_id?: string | null
          ghl_location_id: string
          id?: number
          inbound_message: string
          inbound_message_id: string
          input_tokens?: number | null
          model?: string | null
          output_tokens?: number | null
          prompt_version?: string | null
          reasoning?: string | null
          scheduled_for?: string | null
          scheduled_message_id?: string | null
          score?: number | null
        }
        Update: {
          brand?: string
          brand_id?: string | null
          cancelled_at?: string | null
          cancelled_reason?: string | null
          channel?: string
          contact_context?: Json | null
          contact_id?: string | null
          conversation_id?: string
          created_at?: string
          decision?: string
          draft_message?: string | null
          error_detail?: string | null
          ghl_draft_id?: string | null
          ghl_location_id?: string
          id?: number
          inbound_message?: string
          inbound_message_id?: string
          input_tokens?: number | null
          model?: string | null
          output_tokens?: number | null
          prompt_version?: string | null
          reasoning?: string | null
          scheduled_for?: string | null
          scheduled_message_id?: string | null
          score?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "sms_draft_log_brand_id_fkey"
            columns: ["brand_id"]
            isOneToOne: false
            referencedRelation: "brand"
            referencedColumns: ["id"]
          },
        ]
      }
      sms_failure_alerts: {
        Row: {
          body_preview: string | null
          claimed_at: string
          contact_id: string | null
          contact_name: string | null
          conversation_id: string
          emailed_at: string | null
          error_code: string | null
          error_text: string | null
          kind: string
          message_id: string
          sent_at: string | null
          source: string | null
          status: string | null
          to_phone: string | null
        }
        ComputedFields: never
        Insert: {
          body_preview?: string | null
          claimed_at?: string
          contact_id?: string | null
          contact_name?: string | null
          conversation_id: string
          emailed_at?: string | null
          error_code?: string | null
          error_text?: string | null
          kind?: string
          message_id: string
          sent_at?: string | null
          source?: string | null
          status?: string | null
          to_phone?: string | null
        }
        Update: {
          body_preview?: string | null
          claimed_at?: string
          contact_id?: string | null
          contact_name?: string | null
          conversation_id?: string
          emailed_at?: string | null
          error_code?: string | null
          error_text?: string | null
          kind?: string
          message_id?: string
          sent_at?: string | null
          source?: string | null
          status?: string | null
          to_phone?: string | null
        }
        Relationships: []
      }
      staff_assignment_deletions: {
        Row: {
          assignment: NonNullable<Json>
          assignment_id: string
          booking_id: string | null
          deleted_at: string
          deleted_by: string | null
          id: string
          reason: string | null
          removed_lines: NonNullable<Json>
          staff_id: string | null
        }
        ComputedFields: never
        Insert: {
          assignment: NonNullable<Json>
          assignment_id: string
          booking_id?: string | null
          deleted_at?: string
          deleted_by?: string | null
          id?: string
          reason?: string | null
          removed_lines?: NonNullable<Json>
          staff_id?: string | null
        }
        Update: {
          assignment?: NonNullable<Json>
          assignment_id?: string
          booking_id?: string | null
          deleted_at?: string
          deleted_by?: string | null
          id?: string
          reason?: string | null
          removed_lines?: NonNullable<Json>
          staff_id?: string | null
        }
        Relationships: []
      }
      staff_members: {
        Row: {
          created_at: string
          email: string | null
          full_name: string
          hourly_rate: number
          id: string
          is_active: boolean
          payroll_type: string
          phone: string | null
          role: string
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string | null
          full_name: string
          hourly_rate?: number
          id?: string
          is_active?: boolean
          payroll_type?: string
          phone?: string | null
          role: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          email?: string | null
          full_name?: string
          hourly_rate?: number
          id?: string
          is_active?: boolean
          payroll_type?: string
          phone?: string | null
          role?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: []
      }
      staff_notifications: {
        Row: {
          assignment_id: string | null
          attempts: number
          booking_id: string | null
          claimed_at: string | null
          created_at: string
          dedupe_key: string
          id: string
          kind: string
          last_error: string | null
          payload: NonNullable<Json>
          recipient: string
          sent_at: string | null
          staff_id: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          assignment_id?: string | null
          attempts?: number
          booking_id?: string | null
          claimed_at?: string | null
          created_at?: string
          dedupe_key: string
          id?: string
          kind: string
          last_error?: string | null
          payload?: NonNullable<Json>
          recipient: string
          sent_at?: string | null
          staff_id?: string | null
          status?: string
        }
        Update: {
          assignment_id?: string | null
          attempts?: number
          booking_id?: string | null
          claimed_at?: string | null
          created_at?: string
          dedupe_key?: string
          id?: string
          kind?: string
          last_error?: string | null
          payload?: NonNullable<Json>
          recipient?: string
          sent_at?: string | null
          staff_id?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_notifications_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_notifications_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "staff_notifications_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "staff_notifications_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "booking_custodial_staff"
            referencedColumns: ["staff_id"]
          },
          {
            foreignKeyName: "staff_notifications_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staff_members"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_payroll_items: {
        Row: {
          amount: number
          assignment_id: string
          created_at: string
          description: string | null
          hours: number | null
          id: string
          is_historical: boolean | null
          metadata: Json | null
          paid_at: string | null
          paid_status: string
          pay_category: string
          pay_type: string | null
          rate: number | null
          staff_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          assignment_id: string
          created_at?: string
          description?: string | null
          hours?: number | null
          id?: string
          is_historical?: boolean | null
          metadata?: Json | null
          paid_at?: string | null
          paid_status?: string
          pay_category: string
          pay_type?: string | null
          rate?: number | null
          staff_id: string
          updated_at?: string
        }
        Update: {
          amount?: number
          assignment_id?: string
          created_at?: string
          description?: string | null
          hours?: number | null
          id?: string
          is_historical?: boolean | null
          metadata?: Json | null
          paid_at?: string | null
          paid_status?: string
          pay_category?: string
          pay_type?: string | null
          rate?: number | null
          staff_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_payroll_items_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "booking_staff_assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_payroll_items_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "booking_custodial_staff"
            referencedColumns: ["staff_id"]
          },
          {
            foreignKeyName: "staff_payroll_items_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staff_members"
            referencedColumns: ["id"]
          },
        ]
      }
      standalone_cleaning_reports: {
        Row: {
          assignment_id: string
          clean_check_bathrooms_cleaned: boolean | null
          clean_check_deep_cleaning_done: boolean | null
          clean_check_equipment_stored: boolean | null
          clean_check_floors_swept_mopped: boolean | null
          clean_check_front_door_locked: boolean | null
          clean_check_kitchen_cleaned: boolean | null
          clean_check_lights_off: boolean | null
          clean_check_office_door_locked: boolean | null
          clean_check_tables_chairs_arranged: boolean | null
          clean_check_trash_removed: boolean | null
          cleaner_id: string
          cleaner_name: string
          cleaner_role: string
          completed_at: string | null
          created_at: string
          damage_description: string | null
          damage_found: boolean | null
          id: string
          inventory_items: Json | null
          inventory_update_needed: boolean | null
          issues_found: boolean | null
          issues_notes: string | null
          media_bathrooms: Json | null
          media_deep_cleaning: Json | null
          media_front_door: Json | null
          media_kitchen: Json | null
          media_main_area: Json | null
          media_rack: Json | null
          status: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assignment_id: string
          clean_check_bathrooms_cleaned?: boolean | null
          clean_check_deep_cleaning_done?: boolean | null
          clean_check_equipment_stored?: boolean | null
          clean_check_floors_swept_mopped?: boolean | null
          clean_check_front_door_locked?: boolean | null
          clean_check_kitchen_cleaned?: boolean | null
          clean_check_lights_off?: boolean | null
          clean_check_office_door_locked?: boolean | null
          clean_check_tables_chairs_arranged?: boolean | null
          clean_check_trash_removed?: boolean | null
          cleaner_id: string
          cleaner_name: string
          cleaner_role: string
          completed_at?: string | null
          created_at?: string
          damage_description?: string | null
          damage_found?: boolean | null
          id?: string
          inventory_items?: Json | null
          inventory_update_needed?: boolean | null
          issues_found?: boolean | null
          issues_notes?: string | null
          media_bathrooms?: Json | null
          media_deep_cleaning?: Json | null
          media_front_door?: Json | null
          media_kitchen?: Json | null
          media_main_area?: Json | null
          media_rack?: Json | null
          status?: string | null
          updated_at?: string
        }
        Update: {
          assignment_id?: string
          clean_check_bathrooms_cleaned?: boolean | null
          clean_check_deep_cleaning_done?: boolean | null
          clean_check_equipment_stored?: boolean | null
          clean_check_floors_swept_mopped?: boolean | null
          clean_check_front_door_locked?: boolean | null
          clean_check_kitchen_cleaned?: boolean | null
          clean_check_lights_off?: boolean | null
          clean_check_office_door_locked?: boolean | null
          clean_check_tables_chairs_arranged?: boolean | null
          clean_check_trash_removed?: boolean | null
          cleaner_id?: string
          cleaner_name?: string
          cleaner_role?: string
          completed_at?: string | null
          created_at?: string
          damage_description?: string | null
          damage_found?: boolean | null
          id?: string
          inventory_items?: Json | null
          inventory_update_needed?: boolean | null
          issues_found?: boolean | null
          issues_notes?: string | null
          media_bathrooms?: Json | null
          media_deep_cleaning?: Json | null
          media_front_door?: Json | null
          media_kitchen?: Json | null
          media_main_area?: Json | null
          media_rack?: Json | null
          status?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "standalone_cleaning_reports_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "booking_staff_assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "standalone_cleaning_reports_cleaner_id_fkey"
            columns: ["cleaner_id"]
            isOneToOne: false
            referencedRelation: "booking_custodial_staff"
            referencedColumns: ["staff_id"]
          },
          {
            foreignKeyName: "standalone_cleaning_reports_cleaner_id_fkey"
            columns: ["cleaner_id"]
            isOneToOne: false
            referencedRelation: "staff_members"
            referencedColumns: ["id"]
          },
        ]
      }
      stripe_connect_transfers: {
        Row: {
          attempts: number
          booking_addon_invoice_id: string | null
          booking_id: string | null
          charge_id: string | null
          checkout_session_id: string | null
          created_at: string
          currency: string
          destination_account_id: string
          error_code: string | null
          error_message: string | null
          gross_amount_cents: number
          id: string
          internal_invoice_id: string | null
          invoice_id: string | null
          invoice_number: string | null
          mechanism: string
          metadata: NonNullable<Json>
          payment_intent_id: string | null
          platform_retained_amount_cents: number
          reservation_number: string | null
          status: string
          stripe_event_id: string | null
          stripe_invoice_id: string | null
          transfer_amount_cents: number
          transfer_id: string | null
          transfer_percent: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          booking_addon_invoice_id?: string | null
          booking_id?: string | null
          charge_id?: string | null
          checkout_session_id?: string | null
          created_at?: string
          currency?: string
          destination_account_id?: string
          error_code?: string | null
          error_message?: string | null
          gross_amount_cents: number
          id?: string
          internal_invoice_id?: string | null
          invoice_id?: string | null
          invoice_number?: string | null
          mechanism?: string
          metadata?: NonNullable<Json>
          payment_intent_id?: string | null
          platform_retained_amount_cents: number
          reservation_number?: string | null
          status?: string
          stripe_event_id?: string | null
          stripe_invoice_id?: string | null
          transfer_amount_cents: number
          transfer_id?: string | null
          transfer_percent?: number
          updated_at?: string
        }
        Update: {
          attempts?: number
          booking_addon_invoice_id?: string | null
          booking_id?: string | null
          charge_id?: string | null
          checkout_session_id?: string | null
          created_at?: string
          currency?: string
          destination_account_id?: string
          error_code?: string | null
          error_message?: string | null
          gross_amount_cents?: number
          id?: string
          internal_invoice_id?: string | null
          invoice_id?: string | null
          invoice_number?: string | null
          mechanism?: string
          metadata?: NonNullable<Json>
          payment_intent_id?: string | null
          platform_retained_amount_cents?: number
          reservation_number?: string | null
          status?: string
          stripe_event_id?: string | null
          stripe_invoice_id?: string | null
          transfer_amount_cents?: number
          transfer_id?: string | null
          transfer_percent?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "stripe_connect_transfers_booking_addon_invoice_id_fkey"
            columns: ["booking_addon_invoice_id"]
            isOneToOne: false
            referencedRelation: "booking_addon_invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stripe_connect_transfers_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stripe_connect_transfers_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "stripe_connect_transfers_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "stripe_connect_transfers_internal_invoice_id_fkey"
            columns: ["internal_invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      stripe_event_log: {
        Row: {
          booking_id: string | null
          event_id: string
          event_type: string
          id: string
          metadata: Json | null
          processed_at: string | null
        }
        ComputedFields: never
        Insert: {
          booking_id?: string | null
          event_id: string
          event_type: string
          id?: string
          metadata?: Json | null
          processed_at?: string | null
        }
        Update: {
          booking_id?: string | null
          event_id?: string
          event_type?: string
          id?: string
          metadata?: Json | null
          processed_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stripe_event_log_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stripe_event_log_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "stripe_event_log_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      test_bookings_archive: {
        Row: {
          archived_at: string
          booking: NonNullable<Json>
          booking_id: string
          reason: string
          related: NonNullable<Json>
          reservation_number: string | null
        }
        ComputedFields: never
        Insert: {
          archived_at?: string
          booking: NonNullable<Json>
          booking_id: string
          reason: string
          related: NonNullable<Json>
          reservation_number?: string | null
        }
        Update: {
          archived_at?: string
          booking?: NonNullable<Json>
          booking_id?: string
          reason?: string
          related?: NonNullable<Json>
          reservation_number?: string | null
        }
        Relationships: []
      }
      tracking_event: {
        Row: {
          anonymous_id: string | null
          booking_id: string | null
          client_ip: string | null
          created_at: string
          email: string | null
          event_id: string | null
          event_name: string
          id: string
          lead_id: string | null
          occurred_at: string
          page_url: string | null
          props: Json | null
          referrer: string | null
          session_id: string | null
          user_agent: string | null
          visitor_id: string | null
        }
        ComputedFields: never
        Insert: {
          anonymous_id?: string | null
          booking_id?: string | null
          client_ip?: string | null
          created_at?: string
          email?: string | null
          event_id?: string | null
          event_name: string
          id?: string
          lead_id?: string | null
          occurred_at?: string
          page_url?: string | null
          props?: Json | null
          referrer?: string | null
          session_id?: string | null
          user_agent?: string | null
          visitor_id?: string | null
        }
        Update: {
          anonymous_id?: string | null
          booking_id?: string | null
          client_ip?: string | null
          created_at?: string
          email?: string | null
          event_id?: string | null
          event_name?: string
          id?: string
          lead_id?: string | null
          occurred_at?: string
          page_url?: string | null
          props?: Json | null
          referrer?: string | null
          session_id?: string | null
          user_agent?: string | null
          visitor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tracking_event_visitor_id_fkey"
            columns: ["visitor_id"]
            isOneToOne: false
            referencedRelation: "tracking_visitor"
            referencedColumns: ["id"]
          },
        ]
      }
      tracking_session: {
        Row: {
          anonymous_id: string
          id: string
          landing_page: string | null
          last_activity_at: string
          referrer: string | null
          started_at: string
          utm: Json | null
          visitor_id: string | null
        }
        ComputedFields: never
        Insert: {
          anonymous_id: string
          id: string
          landing_page?: string | null
          last_activity_at?: string
          referrer?: string | null
          started_at?: string
          utm?: Json | null
          visitor_id?: string | null
        }
        Update: {
          anonymous_id?: string
          id?: string
          landing_page?: string | null
          last_activity_at?: string
          referrer?: string | null
          started_at?: string
          utm?: Json | null
          visitor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tracking_session_visitor_id_fkey"
            columns: ["visitor_id"]
            isOneToOne: false
            referencedRelation: "tracking_visitor"
            referencedColumns: ["id"]
          },
        ]
      }
      tracking_visitor: {
        Row: {
          ad_consent: boolean | null
          analytics_consent: boolean | null
          anonymous_id: string
          booking_id: string | null
          consent_updated_at: string | null
          email: string | null
          fbc: string | null
          fbp: string | null
          first_landing_page: string | null
          first_referrer: string | null
          first_seen_at: string
          first_touch_at: string | null
          first_utm: Json | null
          id: string
          last_ip: string | null
          last_seen_at: string
          last_touch_at: string | null
          last_user_agent: string | null
          last_utm: Json | null
          lead_id: string | null
        }
        ComputedFields: never
        Insert: {
          ad_consent?: boolean | null
          analytics_consent?: boolean | null
          anonymous_id: string
          booking_id?: string | null
          consent_updated_at?: string | null
          email?: string | null
          fbc?: string | null
          fbp?: string | null
          first_landing_page?: string | null
          first_referrer?: string | null
          first_seen_at?: string
          first_touch_at?: string | null
          first_utm?: Json | null
          id?: string
          last_ip?: string | null
          last_seen_at?: string
          last_touch_at?: string | null
          last_user_agent?: string | null
          last_utm?: Json | null
          lead_id?: string | null
        }
        Update: {
          ad_consent?: boolean | null
          analytics_consent?: boolean | null
          anonymous_id?: string
          booking_id?: string | null
          consent_updated_at?: string | null
          email?: string | null
          fbc?: string | null
          fbp?: string | null
          first_landing_page?: string | null
          first_referrer?: string | null
          first_seen_at?: string
          first_touch_at?: string | null
          first_utm?: Json | null
          id?: string
          last_ip?: string | null
          last_seen_at?: string
          last_touch_at?: string | null
          last_user_agent?: string | null
          last_utm?: Json | null
          lead_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tracking_visitor_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tracking_visitor_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "tracking_visitor_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "tracking_visitor_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "popup_leads"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      venue_access_code: {
        Row: {
          code: string
          id: number
          label: string | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          code: string
          id?: number
          label?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          code?: string
          id?: number
          label?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      venue_access_content: {
        Row: {
          entry_steps: NonNullable<Json>
          id: number
          lighting_steps: NonNullable<Json>
          updated_at: string
          updated_by: string | null
          venue_rules: NonNullable<Json>
          wifi_network: string | null
          wifi_password: string | null
        }
        ComputedFields: never
        Insert: {
          entry_steps?: NonNullable<Json>
          id?: number
          lighting_steps?: NonNullable<Json>
          updated_at?: string
          updated_by?: string | null
          venue_rules?: NonNullable<Json>
          wifi_network?: string | null
          wifi_password?: string | null
        }
        Update: {
          entry_steps?: NonNullable<Json>
          id?: number
          lighting_steps?: NonNullable<Json>
          updated_at?: string
          updated_by?: string | null
          venue_rules?: NonNullable<Json>
          wifi_network?: string | null
          wifi_password?: string | null
        }
        Relationships: []
      }
      venue_config: {
        Row: {
          description: string | null
          id: string
          key: string
          updated_at: string
          value: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          description?: string | null
          id?: string
          key: string
          updated_at?: string
          value: NonNullable<Json>
        }
        Update: {
          description?: string | null
          id?: string
          key?: string
          updated_at?: string
          value?: NonNullable<Json>
        }
        Relationships: []
      }
      venue_pricing: {
        Row: {
          category: string
          created_at: string | null
          description: string | null
          extra_fee: number | null
          id: string
          is_active: boolean | null
          item_key: string
          label: string
          price: number
          price_unit: string
          sort_order: number | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string | null
          description?: string | null
          extra_fee?: number | null
          id?: string
          is_active?: boolean | null
          item_key: string
          label: string
          price: number
          price_unit?: string
          sort_order?: number | null
          updated_at?: string | null
        }
        Update: {
          category?: string
          created_at?: string | null
          description?: string | null
          extra_fee?: number | null
          id?: string
          is_active?: boolean | null
          item_key?: string
          label?: string
          price?: number
          price_unit?: string
          sort_order?: number | null
          updated_at?: string | null
        }
        Relationships: []
      }
      venue_pricing_changes: {
        Row: {
          changed_at: string
          changed_by: string | null
          id: string
          item_key: string
          new_values: NonNullable<Json>
          old_values: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          changed_by?: string | null
          id?: string
          item_key: string
          new_values: NonNullable<Json>
          old_values: NonNullable<Json>
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          id?: string
          item_key?: string
          new_values?: NonNullable<Json>
          old_values?: NonNullable<Json>
        }
        Relationships: []
      }
    }
    Views: {
      booking_custodial_staff: {
        Row: {
          booking_id: string | null
          staff_email: string | null
          staff_id: string | null
          staff_name: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "booking_staff_assignments_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_staff_assignments_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_bar_service_bookings"
            referencedColumns: ["booking_id"]
          },
          {
            foreignKeyName: "booking_staff_assignments_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "v_paid_booking_attribution"
            referencedColumns: ["booking_id"]
          },
        ]
      }
      v_bar_service_bookings: {
        Row: {
          bar_client_phone_released: boolean | null
          bar_customer_contacted: boolean | null
          bar_customer_contacted_at: string | null
          bar_guest_count: number | null
          bar_package: string | null
          bar_package_label: string | null
          bar_rate_per_guest: number | null
          bar_subtotal: number | null
          bar_vendor_email: string | null
          bar_vendor_id: string | null
          bar_vendor_name: string | null
          booking_id: string | null
          email: string | null
          end_time: string | null
          event_date: string | null
          full_name: string | null
          lifecycle_status: string | null
          number_of_guests: number | null
          phone: string | null
          pre_event_ready: string | null
          reservation_number: string | null
          start_time: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "bookings_bar_vendor_id_fkey"
            columns: ["bar_vendor_id"]
            isOneToOne: false
            referencedRelation: "booking_custodial_staff"
            referencedColumns: ["staff_id"]
          },
          {
            foreignKeyName: "bookings_bar_vendor_id_fkey"
            columns: ["bar_vendor_id"]
            isOneToOne: false
            referencedRelation: "staff_members"
            referencedColumns: ["id"]
          },
        ]
      }
      v_booking_funnel_daily: {
        Row: {
          book_landing_views: number | null
          booking_started: number | null
          bookings_created: number | null
          checkouts_started: number | null
          day: string | null
          deposits_paid: number | null
          leads: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      v_channel_performance: {
        Row: {
          avg_contract_value: number | null
          campaign: string | null
          channel: string | null
          contract_revenue: number | null
          paid_bookings: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      v_meta_creative_geo_performance: {
        Row: {
          contract_revenue: number | null
          creative: string | null
          geo_adset: string | null
          paid_bookings: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      v_meta_creative_performance: {
        Row: {
          avg_contract_value: number | null
          contract_revenue: number | null
          creative: string | null
          deposit_revenue: number | null
          first_paid_booking: string | null
          meta_ad_id: string | null
          most_recent_paid_booking: string | null
          paid_bookings: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      v_meta_delivery_health: {
        Row: {
          day: string | null
          event_name: string | null
          events: number | null
          reported_value: number | null
          status: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      v_meta_geo_performance: {
        Row: {
          avg_contract_value: number | null
          contract_revenue: number | null
          deposit_revenue: number | null
          geo_adset: string | null
          meta_adset_id: string | null
          paid_bookings: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      v_paid_booking_attribution: {
        Row: {
          ad_consent: boolean | null
          balance_amount: number | null
          booking_created_at: string | null
          booking_id: string | null
          booking_origin: Database["public"]["Enums"]["booking_origin"] | null
          booking_status: Database["public"]["Enums"]["booking_status"] | null
          booking_type: Database["public"]["Enums"]["booking_type"] | null
          campaign: string | null
          channel: string | null
          contract_total: number | null
          creative: string | null
          currency: string | null
          deposit_base: number | null
          deposit_charged: number | null
          deposit_paid_at: string | null
          event_date: string | null
          event_type: string | null
          fbc: string | null
          fbp: string | null
          first_landing_page: string | null
          first_referrer: string | null
          first_touch_ad: string | null
          first_touch_ad_id: string | null
          first_touch_adset: string | null
          first_touch_adset_id: string | null
          first_touch_at: string | null
          first_touch_campaign: string | null
          first_touch_campaign_id: string | null
          first_touch_medium: string | null
          first_touch_placement: string | null
          first_touch_source: string | null
          geo_adset: string | null
          last_touch_ad: string | null
          last_touch_ad_id: string | null
          last_touch_adset: string | null
          last_touch_adset_id: string | null
          last_touch_at: string | null
          last_touch_campaign: string | null
          last_touch_campaign_id: string | null
          last_touch_medium: string | null
          last_touch_placement: string | null
          last_touch_source: string | null
          meta_ad_id: string | null
          meta_adset_id: string | null
          meta_campaign_id: string | null
          meta_delivery_status: string | null
          meta_placement: string | null
          meta_purchase_event_id: string | null
          meta_skip_reason: string | null
          number_of_guests: number | null
          payment_status: Database["public"]["Enums"]["payment_status"] | null
          reservation_number: string | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: {
      _apply_cleaning_inventory: {
        Args: { p_items: Json; p_note: string }
        Returns: number
      }
      _assert_admin_or_service: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      _assert_staff_caller: { Args: { p_staff_id: string }; Returns: undefined }
      _booking_collected: { Args: { p_booking_id: string }; Returns: Json }
      _booking_event_end_at: { Args: { p_booking_id: string }; Returns: string }
      _booking_event_start_at: {
        Args: { p_booking_id: string }
        Returns: string
      }
      _booking_production_package: {
        Args: { p_booking_id: string }
        Returns: Json
      }
      _booking_slot_conflict: {
        Args: {
          p_date: string
          p_end: string
          p_end_date: string
          p_ignore?: string
          p_start: string
          p_type: string
        }
        Returns: string
      }
      _cancelled_booking_collected: {
        Args: { p_booking_id: string }
        Returns: number
      }
      _cancelled_collections_unchecked: {
        Args: Record<PropertyKey, never>
        Returns: {
          amt: number
          booking_id: string
          d: string
          descr: string
          split: string
          ts: string
        }[]
      }
      _cleaning_media: { Args: { k: string; p: Json }; Returns: Json }
      _cleaning_media_count: { Args: { k: string; p: Json }; Returns: number }
      _ensure_price_basis: {
        Args: { p_booking_id: string; p_persist?: boolean }
        Returns: {
          booking_id: string
          created_at: string
          discount_applies_to: string | null
          discount_type: string | null
          discount_value: number | null
          hourly_rate: number | null
          package_rate: number | null
          priced_end_time: string | null
          priced_package_end_time: string | null
          priced_package_start_time: string | null
          priced_start_time: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "booking_price_basis"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      _first_name: { Args: { p_name: string }; Returns: string }
      _hours_between: {
        Args: { p_end: string; p_start: string }
        Returns: number
      }
      _internal_call_headers: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      _is_admin_or_service: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      _is_cleaning_assignment: {
        Args: { p_role: string; p_type: string }
        Returns: boolean
      }
      _is_staff_caller: { Args: { p_staff_id: string }; Returns: boolean }
      _kick_push: { Args: Record<PropertyKey, never>; Returns: undefined }
      _kick_staff_notices: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      _lease_calendar: {
        Args: { p_from: string; p_tenant: string; p_to: string }
        Returns: Json
      }
      _lease_day_conflict_kind: {
        Args: {
          p_day: string
          p_end: string
          p_ignore_request?: string
          p_start: string
          p_tenant: string
        }
        Returns: string
      }
      _lease_for_day: {
        Args: { p_day: string; p_tenant: string }
        Returns: {
          cleaning_minimum: number | null
          created_at: string
          deposit_amount: number | null
          deposit_held: number
          event_price: number | null
          extra_hour_rate: number | null
          extra_hour_rate_unapproved: number | null
          id: string
          included_extra_hours: number | null
          insurance_expires_at: string | null
          insurance_received_at: string | null
          insurance_required: string | null
          monthly_rent: number | null
          rent_auto_invoice: boolean
          rent_due_day: number | null
          rent_send_day: number | null
          rent_waived_months: string[]
          schedule: string | null
          status: string
          tenant_id: string
          term_end: string | null
          term_start: string | null
          terms_notes: string | null
          title: string
          updated_at: string
          weekend_social_fee: number | null
        }
        SetofOptions: {
          from: "*"
          to: "leases"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      _lease_hours_rule_code: {
        Args: {
          p_end: string
          p_from: string
          p_ignore_request?: string
          p_kind: string
          p_start: string
          p_tenant: string
          p_to: string
        }
        Returns: Json
      }
      _lease_portal_code_hash: {
        Args: { p_code: string; p_contact: string }
        Returns: string
      }
      _lease_portal_contact: {
        Args: { p_email: string }
        Returns: {
          created_at: string
          email: string | null
          id: string
          name: string
          notes: string | null
          phone: string | null
          receives_invoices: boolean
          role: string | null
          tenant_id: string
        }
        SetofOptions: {
          from: "*"
          to: "lease_contacts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      _lease_regular_blocks: {
        Args: { p_from: string; p_tenant: string; p_to: string }
        Returns: {
          block_type: string
          booking_id: string | null
          created_at: string
          end_date: string
          end_time: string | null
          id: string
          lease_hours_request_id: string | null
          lease_social_request_id: string | null
          lease_tenant_id: string | null
          notes: string | null
          source: string
          start_date: string
          start_time: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "availability_blocks"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      _lease_regular_hours: {
        Args: { p_from: string; p_tenant: string; p_to: string }
        Returns: Json
      }
      _lease_rent_next: {
        Args: { p_from: string; p_preview_lease?: string; p_tenant: string }
        Returns: Json
      }
      _lease_request_charge_plan: {
        Args: {
          p_amount?: number
          p_hours?: number
          p_id: string
          p_kind: string
          p_no_charge?: boolean
        }
        Returns: Json
      }
      _lease_request_for: {
        Args: {
          p_action: string
          p_input?: Json
          p_link_id: string
          p_link_tenant: string
          p_tenant?: string
        }
        Returns: Json
      }
      _lease_social_day_conflict: {
        Args: {
          p_day: string
          p_end: string
          p_ignore_request?: string
          p_start: string
          p_tenant: string
        }
        Returns: string
      }
      _lease_social_earliest_date: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      _lease_social_own_overlap: {
        Args: {
          p_date: string
          p_end: string
          p_ignore_request?: string
          p_start: string
          p_tenant: string
        }
        Returns: string
      }
      _lease_social_rule_check: {
        Args: {
          p_date: string
          p_end: string
          p_ignore_request?: string
          p_start: string
          p_tenant: string
        }
        Returns: string
      }
      _lease_social_rule_code: {
        Args: {
          p_date: string
          p_end: string
          p_ignore_request?: string
          p_start: string
          p_tenant: string
        }
        Returns: Json
      }
      _lease_span_conflict: {
        Args: {
          p_date: string
          p_end: string
          p_ignore_request?: string
          p_start: string
          p_tenant: string
        }
        Returns: Json
      }
      _lease_today: { Args: Record<PropertyKey, never>; Returns: string }
      _lifecycle_transition_allowed: {
        Args: { p_from: string; p_to: string }
        Returns: boolean
      }
      _mask_phone: { Args: { p_phone: string }; Returns: string }
      _open_refund_review_after_payment: {
        Args: { p_booking_id: string; p_source: string }
        Returns: undefined
      }
      _payroll_not_payable_reason: {
        Args: { p_assignment_id: string; p_paid_status: string }
        Returns: string
      }
      _price_at_window: {
        Args: {
          p_basis: Omit<
            Database["public"]["Tables"]["booking_price_basis"]["Row"],
            Database["public"]["Tables"]["booking_price_basis"]["ComputedFields"]
          >
          p_booking: Omit<
            Database["public"]["Tables"]["bookings"]["Row"],
            Database["public"]["Tables"]["bookings"]["ComputedFields"]
          >
          p_end: string
          p_pkg_end: string
          p_pkg_start: string
          p_start: string
        }
        Returns: Json
      }
      _production_edit_deadline: {
        Args: { p_booking_id: string }
        Returns: string
      }
      _production_schedule_payload: {
        Args: { p_booking_id: string }
        Returns: Json
      }
      _queue_push: {
        Args: {
          p_body: string
          p_dedupe_key: string
          p_kind: string
          p_path: string
          p_title: string
          p_user_id: string
        }
        Returns: boolean
      }
      _queue_staff_notice: {
        Args: {
          p_assignment_id: string
          p_booking_id: string
          p_dedupe_key: string
          p_kick?: boolean
          p_kind: string
          p_payload: Json
          p_recipient: string
          p_staff_id: string
        }
        Returns: boolean
      }
      _reschedule_price_preview: {
        Args: {
          p_booking_id: string
          p_new_end: string
          p_new_pkg_end: string
          p_new_pkg_start: string
          p_new_start: string
        }
        Returns: Json
      }
      _revenue_ledger_unchecked: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          amount: number
          booking_id: string
          booking_origin: string
          booking_type: string
          created_at: string
          description: string
          entry_date: string
          event_date: string
          event_type: string
          guest_name: string
          invoice_id: string
          invoice_number: string
          item_category: string
          item_type: string
          payment_split: string
          quantity: number
          reservation_number: string
          source: string
        }[]
      }
      _revenue_rollup_unchecked: {
        Args: { p_end_date: string; p_grain: string; p_start_date: string }
        Returns: {
          addon_revenue: number
          bar_revenue: number
          baseline_revenue: number
          booking_count: number
          booking_revenue: number
          cancelled_collected: number
          cancelled_count: number
          cancelled_held: number
          cancelled_kept_count: number
          cancelled_kept_revenue: number
          cancelled_refunded: number
          cancelled_unrecorded_amount: number
          cancelled_unrecorded_count: number
          card_fees: number
          cleaning_revenue: number
          collected_gross: number
          collected_net: number
          discount_amount: number
          external_amount: number
          external_count: number
          invoice_count: number
          invoice_revenue: number
          other_revenue: number
          payment_days: number
          period_start: string
          production_revenue: number
          tax_amount: number
        }[]
      }
      _services_settle_basis: {
        Args: { p_booking_id: string; p_package_cost: number }
        Returns: undefined
      }
      _settle_price_window: {
        Args: { p_booking_id: string; p_window: Json }
        Returns: undefined
      }
      _slot_taken_by_other: {
        Args: {
          p_b: Omit<
            Database["public"]["Tables"]["bookings"]["Row"],
            Database["public"]["Tables"]["bookings"]["ComputedFields"]
          >
          p_include_holds: boolean
        }
        Returns: string
      }
      _staff_notice_payload: {
        Args: { p_assignment_id: string }
        Returns: Json
      }
      _staff_role_key: {
        Args: { p_role: string; p_type: string }
        Returns: string
      }
      _sync_cancelled_payment_status: {
        Args: { p_booking_id: string }
        Returns: undefined
      }
      _sync_lease_rent: { Args: { p_tenant: string }; Returns: undefined }
      _sync_report_ticket: {
        Args: {
          p_booking_id: string
          p_priority: string
          p_report_id: string
          p_text: string
          p_title: string
        }
        Returns: string
      }
      _void_unpaid_payroll: {
        Args: { p_assignment_ids: string[]; p_reason: string }
        Returns: undefined
      }
      add_internal_note: {
        Args: { _author_id: string; _booking_id: string; _note: string }
        Returns: undefined
      }
      add_lease_extra_hours: {
        Args: {
          p_approved: boolean
          p_date: string
          p_description: string
          p_hours: number
          p_notes?: string
          p_tenant: string
        }
        Returns: Json
      }
      admin_apply_booking_services: {
        Args: {
          p_actor_id?: string
          p_amounts: Json
          p_booking_id: string
          p_config: Json
          p_expected_updated_at: string
          p_mode: string
          p_reason?: string
        }
        Returns: Json
      }
      admin_assign_bar_vendor: {
        Args: { p_booking_id: string; p_vendor_id: string }
        Returns: Json
      }
      admin_assignments_missing_hours: {
        Args: Record<PropertyKey, never>
        Returns: {
          assignment_id: string
          assignment_role: string
          booking_id: string
          event_date: string
          hourly_rate: number
          reservation_number: string
          staff_id: string
          staff_name: string
        }[]
      }
      admin_booking_close_eta: { Args: { p_booking_id: string }; Returns: Json }
      admin_booking_collected: { Args: { p_booking_id: string }; Returns: Json }
      admin_cancelled_reservations: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          booking_id: string
          booking_origin: string
          cancelled_at: string
          collected: number
          event_date: string
          guest_name: string
          last_refunded_at: string
          net_kept: number
          refund_count: number
          refunded: number
          refunds: Json
          reservation_number: string
        }[]
      }
      admin_close_event: {
        Args: { p_booking_id: string; p_note?: string }
        Returns: Json
      }
      admin_close_event_silently: {
        Args: { p_booking_id: string; p_reason: string }
        Returns: Json
      }
      admin_completed_work_without_pay: {
        Args: Record<PropertyKey, never>
        Returns: {
          assignment_id: string
          assignment_role: string
          booking_id: string
          reservation_number: string
          staff_id: string
          staff_name: string
          work_date: string
        }[]
      }
      admin_create_blocking_booking: { Args: { p: Json }; Returns: Json }
      admin_create_series_balance_invoice: {
        Args: { p_booking_id: string }
        Returns: Json
      }
      admin_create_services_invoice: {
        Args: { p_review_id: string }
        Returns: Json
      }
      admin_delete_staff_assignment: {
        Args: { p_assignment_id: string; p_reason?: string }
        Returns: Json
      }
      admin_deposit_unconfirmed: {
        Args: { p_hours?: number }
        Returns: {
          booking_id: string
          deposit_paid_at: string
          event_date: string
          full_name: string
          hours_waiting: number
          reservation_number: string
        }[]
      }
      admin_edit_lease_request: {
        Args: { p_id: string; p_input: Json; p_kind: string }
        Returns: Json
      }
      admin_mark_staff_hours_reviewed: {
        Args: { p_note?: string; p_review_id: string }
        Returns: Json
      }
      admin_record_payment: {
        Args: {
          p_amount: number
          p_booking_id: string
          p_confirm_open_link?: boolean
          p_kind: string
          p_method: string
          p_note?: string
          p_paid_at?: string
          p_reference?: string
        }
        Returns: Json
      }
      admin_record_refund: {
        Args: {
          p_amount: number
          p_booking_id: string
          p_method?: string
          p_note?: string
          p_refunded_at: string
          p_stripe_refund_id?: string
        }
        Returns: Json
      }
      admin_record_refund_decision: {
        Args: {
          p_amount: number
          p_booking_id: string
          p_method?: string
          p_note?: string
          p_reference?: string
          p_refunded_at?: string
        }
        Returns: Json
      }
      admin_record_staff_response: {
        Args: { p_assignment_id: string; p_note?: string; p_response: string }
        Returns: Json
      }
      admin_remove_payroll_adjustment: {
        Args: { p_item_id: string; p_reason: string }
        Returns: Json
      }
      admin_resolve_issue_alert: {
        Args: { p_kind: string; p_note?: string; p_report_id: string }
        Returns: Json
      }
      admin_resolve_reschedule_price: {
        Args: {
          p_decision: string
          p_note?: string
          p_reference?: string
          p_review_id: string
        }
        Returns: Json
      }
      admin_resolve_services_price: {
        Args: {
          p_decision: string
          p_note?: string
          p_reference?: string
          p_review_id: string
        }
        Returns: Json
      }
      admin_set_assignment_hours: {
        Args: { p_assignment_id: string; p_hours: number; p_note?: string }
        Returns: Json
      }
      admin_set_assignment_pay: {
        Args: {
          p_amount?: number
          p_assignment_id: string
          p_label?: string
          p_mode: string
          p_rate?: number
          p_reason?: string
        }
        Returns: Json
      }
      admin_set_booking_staffing: {
        Args: {
          p_booking_id: string
          p_no_staff_needed: boolean
          p_roles?: string[]
        }
        Returns: Json
      }
      admin_stuck_bookings: {
        Args: Record<PropertyKey, never>
        Returns: {
          booking_id: string
          booking_origin: string
          event_date: string
          full_name: string
          lifecycle_status: string
          overdue_since: string
          reason: string
          reservation_number: string
        }[]
      }
      admin_transition_booking: {
        Args: {
          p_booking_id: string
          p_force?: boolean
          p_reason?: string
          p_to: string
        }
        Returns: Json
      }
      admin_update_catalog_item: {
        Args: {
          p_description: string
          p_extra_fee: number
          p_is_active: boolean
          p_item_key: string
          p_label: string
          p_price: number
          p_sort_order: number
        }
        Returns: Json
      }
      apply_lease_deposit_to_invoice: {
        Args: { p_actor: string; p_invoice: string; p_session: string }
        Returns: Json
      }
      approve_lease_request: {
        Args: {
          p_amount: number
          p_expected_total: number
          p_hours: number
          p_id: string
          p_kind: string
          p_no_charge: boolean
          p_note: string
        }
        Returns: Json
      }
      auto_fix_missing_jobs: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      booking_readiness: { Args: { p_booking_id: string }; Returns: Json }
      bump_recurring_next_send: {
        Args: { p_invoice_id: string }
        Returns: undefined
      }
      claim_booking_slot: { Args: { p_booking_id: string }; Returns: string }
      claim_expired_driver_licenses: {
        Args: { p_limit?: number }
        Returns: {
          path: string
        }[]
      }
      claim_license_upload_slot: { Args: { p_ip: string }; Returns: boolean }
      claim_production_media_slot: {
        Args: {
          p_content_type: string
          p_file_name: string
          p_path: string
          p_size: number
          p_token: string
        }
        Returns: string
      }
      claim_public_rate_slot: {
        Args: {
          p_bucket: string
          p_ip: string
          p_max: number
          p_window_seconds: number
        }
        Returns: boolean
      }
      claim_push_outbox: {
        Args: { p_limit?: number }
        Returns: {
          attempts: number
          body: string
          claimed_at: string | null
          created_at: string
          dedupe_key: string
          delivered_device_ids: string[]
          devices_attempted: number
          devices_ok: number
          id: string
          kind: string
          last_error: string | null
          path: string
          sent_at: string | null
          status: string
          title: string
          user_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "push_outbox"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      claim_recurring_invoice: {
        Args: { p_expected_next_send: string; p_invoice_id: string }
        Returns: boolean
      }
      claim_staff_notifications: {
        Args: { p_limit?: number }
        Returns: {
          assignment_id: string | null
          attempts: number
          booking_id: string | null
          claimed_at: string | null
          created_at: string
          dedupe_key: string
          id: string
          kind: string
          last_error: string | null
          payload: NonNullable<Json>
          recipient: string
          sent_at: string | null
          staff_id: string | null
          status: string
        }[]
        SetofOptions: {
          from: "*"
          to: "staff_notifications"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      complete_past_event_assignments: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      count_bookings_without_balance_jobs: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      count_bookings_without_host_jobs: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      coupon_paid_uses: { Args: { p_code: string }; Returns: number }
      coupon_unusable_reason: { Args: { p_code: string }; Returns: string }
      create_public_booking: { Args: { p_booking: Json }; Returns: Json }
      current_staff_member_id: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      decide_lease_hours_request: {
        Args: { p_decision: string; p_id: string; p_note?: string }
        Returns: string
      }
      decide_lease_social_request: {
        Args: { p_decision: string; p_id: string; p_note?: string }
        Returns: string
      }
      evaluate_booking_readiness: {
        Args: { p_booking_id: string; p_checklist: string; p_origin: string }
        Returns: Json
      }
      expire_stale_addon_invoices: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      generate_reservation_number: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      get_access_code_for_reservation: {
        Args: { p_email?: string; p_reservation_number?: string }
        Returns: {
          access_released: boolean
          booking_id: string
          code: string
          email: string
          end_time: string
          entry_steps: Json
          event_date: string
          event_type: string
          expires_on: string
          full_name: string
          host_report_step: string
          is_recurring: boolean
          label: string
          lighting_steps: Json
          phone: string
          reservation_number: string
          start_time: string
          venue_rules: Json
          wifi_network: string
          wifi_password: string
        }[]
      }
      get_admin_login_user_id: { Args: { p_email: string }; Returns: string }
      get_bar_package_label: { Args: { p_package: string }; Returns: string }
      get_bar_package_rate: { Args: { p_package: string }; Returns: number }
      get_booking_confirmation: {
        Args: { p_booking_id: string; p_session_id?: string }
        Returns: Json
      }
      get_daily_generated_revenue: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          addon_generated: number
          bar_generated: number
          baseline_generated: number
          booking_count: number
          cleaning_generated: number
          discount_generated: number
          generated_date: string
          production_generated: number
          tax_generated: number
          total_generated: number
        }[]
      }
      get_daily_generated_revenue_unchecked: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          addon_generated: number
          bar_generated: number
          baseline_generated: number
          booking_count: number
          cleaning_generated: number
          discount_generated: number
          generated_date: string
          production_generated: number
          tax_generated: number
          total_generated: number
        }[]
      }
      get_daily_revenue: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          addon_revenue: number
          bar_revenue: number
          baseline_revenue: number
          booking_count: number
          cancelled_collected: number
          cancelled_held: number
          cancelled_kept_revenue: number
          cancelled_refunded: number
          cancelled_unrecorded_amount: number
          card_fees: number
          cleaning_revenue: number
          collected_gross: number
          collected_net: number
          discount_amount: number
          external_amount: number
          external_count: number
          fee_revenue: number
          invoice_revenue: number
          other_revenue: number
          production_revenue: number
          revenue_date: string
          tax_amount: number
          total_revenue: number
        }[]
      }
      get_daily_revenue_unchecked: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          addon_revenue: number
          bar_revenue: number
          baseline_revenue: number
          booking_count: number
          cancelled_collected: number
          cancelled_held: number
          cancelled_kept_revenue: number
          cancelled_refunded: number
          cancelled_unrecorded_amount: number
          card_fees: number
          cleaning_revenue: number
          collected_gross: number
          collected_net: number
          discount_amount: number
          external_amount: number
          external_count: number
          fee_revenue: number
          invoice_revenue: number
          other_revenue: number
          production_revenue: number
          revenue_date: string
          tax_amount: number
          total_revenue: number
        }[]
      }
      get_guest_report_window: {
        Args: { p_email?: string; p_reservation_number?: string }
        Returns: {
          booking_id: string
          email: string
          end_time: string
          event_date: string
          event_ended_at: string
          event_type: string
          full_name: string
          phone: string
          report_is_open: boolean
          report_open_until: string
          report_opens_at: string
          report_submitted: boolean
          reservation_number: string
          start_time: string
        }[]
      }
      get_monthly_revenue: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          addon_revenue: number
          bar_revenue: number
          baseline_revenue: number
          booking_count: number
          cancelled_collected: number
          cancelled_count: number
          cancelled_held: number
          cancelled_kept_revenue: number
          cancelled_refunded: number
          cancelled_unrecorded_amount: number
          cancelled_unrecorded_count: number
          card_fees: number
          cleaning_revenue: number
          collected_gross: number
          collected_net: number
          discount_amount: number
          external_amount: number
          external_count: number
          invoice_revenue: number
          other_revenue: number
          production_revenue: number
          revenue_month: string
          total_revenue: number
          year_month: string
        }[]
      }
      get_monthly_revenue_unchecked: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          addon_revenue: number
          bar_revenue: number
          baseline_revenue: number
          booking_count: number
          cancelled_collected: number
          cancelled_count: number
          cancelled_held: number
          cancelled_kept_revenue: number
          cancelled_refunded: number
          cancelled_unrecorded_amount: number
          cancelled_unrecorded_count: number
          card_fees: number
          cleaning_revenue: number
          collected_gross: number
          collected_net: number
          discount_amount: number
          external_amount: number
          external_count: number
          invoice_revenue: number
          other_revenue: number
          production_revenue: number
          revenue_month: string
          total_revenue: number
          year_month: string
        }[]
      }
      get_payroll_by_role: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          assignment_count: number
          avg_per_assignment: number
          avg_per_staff: number
          hours_worked: number
          payroll_type: string
          staff_count: number
          staff_role: string
          total_amount: number
        }[]
      }
      get_payroll_by_role_unchecked: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          assignment_count: number
          avg_per_assignment: number
          avg_per_staff: number
          hours_worked: number
          payroll_type: string
          staff_count: number
          staff_role: string
          total_amount: number
        }[]
      }
      get_payroll_by_staff: {
        Args: { p_end_date: string; p_staff_id?: string; p_start_date: string }
        Returns: {
          assignment_count: number
          avg_per_assignment: number
          hours_worked: number
          payroll_type: string
          staff_id: string
          staff_name: string
          staff_role: string
          total_amount: number
        }[]
      }
      get_payroll_by_staff_unchecked: {
        Args: { p_end_date: string; p_staff_id?: string; p_start_date: string }
        Returns: {
          assignment_count: number
          avg_per_assignment: number
          hours_worked: number
          payroll_type: string
          staff_id: string
          staff_name: string
          staff_role: string
          total_amount: number
        }[]
      }
      get_payroll_line_items_export: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          amount: number
          assignment_date: string
          assignment_id: string
          assignment_status: string
          assignment_type: string
          booking_id: string
          created_at: string
          description: string
          hours: number
          not_payable_reason: string
          paid_at: string
          paid_status: string
          pay_category: string
          pay_type: string
          payroll_item_id: string
          payroll_type: string
          rate: number
          reservation_number: string
          staff_id: string
          staff_name: string
          staff_role: string
        }[]
      }
      get_payroll_line_items_export_unchecked: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          amount: number
          assignment_date: string
          assignment_id: string
          assignment_status: string
          assignment_type: string
          booking_id: string
          created_at: string
          description: string
          hours: number
          not_payable_reason: string
          paid_at: string
          paid_status: string
          pay_category: string
          pay_type: string
          payroll_item_id: string
          payroll_type: string
          rate: number
          reservation_number: string
          staff_id: string
          staff_name: string
          staff_role: string
        }[]
      }
      get_public_booked_slots: {
        Args: { p_from?: string; p_to?: string }
        Returns: {
          booking_type: string
          end_time: string
          event_date: string
          start_time: string
        }[]
      }
      get_revenue_by_category: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          category: string
          item_count: number
          item_type: string
          total_amount: number
        }[]
      }
      get_revenue_by_category_unchecked: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          category: string
          item_count: number
          item_type: string
          total_amount: number
        }[]
      }
      get_revenue_by_segment: {
        Args: {
          p_end_date: string
          p_segment_by?: string
          p_start_date: string
        }
        Returns: {
          avg_revenue: number
          booking_count: number
          external_amount: number
          external_count: number
          segment: string
          total_revenue: number
        }[]
      }
      get_revenue_by_segment_unchecked: {
        Args: {
          p_end_date: string
          p_segment_by?: string
          p_start_date: string
        }
        Returns: {
          avg_revenue: number
          booking_count: number
          external_amount: number
          external_count: number
          segment: string
          total_revenue: number
        }[]
      }
      get_revenue_line_items_export: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          amount: number
          booking_origin: string
          booking_type: string
          counted_as: string
          created_at: string
          description: string
          event_date: string
          event_type: string
          gross_amount: number
          guest_name: string
          invoice_number: string
          item_category: string
          item_type: string
          net_amount: number
          payment_date: string
          payment_split: string
          quantity: number
          reservation_number: string
          source: string
        }[]
      }
      get_revenue_line_items_export_unchecked: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          amount: number
          booking_origin: string
          booking_type: string
          counted_as: string
          created_at: string
          description: string
          event_date: string
          event_type: string
          gross_amount: number
          guest_name: string
          invoice_number: string
          item_category: string
          item_type: string
          net_amount: number
          payment_date: string
          payment_split: string
          quantity: number
          reservation_number: string
          source: string
        }[]
      }
      get_revenue_summary: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          booking_count: number
          booking_revenue: number
          cancelled_collected: number
          cancelled_count: number
          cancelled_held: number
          cancelled_kept_count: number
          cancelled_kept_revenue: number
          cancelled_refunded: number
          cancelled_unrecorded_amount: number
          cancelled_unrecorded_count: number
          card_fees: number
          collected_gross: number
          collected_net: number
          discount_amount: number
          external_amount: number
          external_count: number
          invoice_count: number
          invoice_revenue: number
          payment_days: number
        }[]
      }
      get_revenue_summary_unchecked: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          booking_count: number
          booking_revenue: number
          cancelled_collected: number
          cancelled_count: number
          cancelled_held: number
          cancelled_kept_count: number
          cancelled_kept_revenue: number
          cancelled_refunded: number
          cancelled_unrecorded_amount: number
          cancelled_unrecorded_count: number
          card_fees: number
          collected_gross: number
          collected_net: number
          discount_amount: number
          external_amount: number
          external_count: number
          invoice_count: number
          invoice_revenue: number
          payment_days: number
        }[]
      }
      get_staff_booking_detail: {
        Args: { p_booking_id: string }
        Returns: Json
      }
      get_staff_bookings: {
        Args: { p_from?: string; p_to?: string }
        Returns: {
          assignment_id: string
          assignment_role: string
          assignment_status: string
          assignment_type: string
          bar_client_phone_released: boolean
          bar_customer_contacted: boolean
          bar_guest_count: number
          bar_package: string
          bar_package_label: string
          booking_id: string
          booking_type: string
          company: string
          customer_contact_due_at: string
          customer_contacted: boolean
          end_time: string
          event_date: string
          event_type: string
          event_type_other: string
          full_name: string
          lifecycle_status: string
          number_of_guests: number
          package: string
          package_end_time: string
          package_start_time: string
          prep: Json
          reservation_number: string
          response_due_at: string
          response_status: string
          scheduled_date: string
          scheduled_end_time: string
          scheduled_start_time: string
          start_time: string
        }[]
      }
      get_staff_payroll_line_items: {
        Args: { p_end_date: string; p_staff_id: string; p_start_date: string }
        Returns: {
          amount: number
          assignment_date: string
          assignment_id: string
          assignment_status: string
          assignment_type: string
          booking_id: string
          created_at: string
          description: string
          hours: number
          paid_at: string
          paid_status: string
          pay_category: string
          pay_type: string
          payroll_item_id: string
          payroll_type: string
          rate: number
          reservation_number: string
          response_status: string
          staff_name: string
          staff_role: string
        }[]
      }
      ghl_apply_booking_status: {
        Args: {
          p_booking_id: string
          p_from_lifecycle: string
          p_from_status: string
          p_lifecycle: string
          p_status: string
        }
        Returns: Json
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_active_staff: { Args: { _user_id: string }; Returns: boolean }
      is_admin_or_staff: { Args: { _user_id: string }; Returns: boolean }
      lease_portal: {
        Args: { p_action: string; p_input?: Json; p_session_hash: string }
        Returns: Json
      }
      lease_portal_issue_code: {
        Args: { p_code: string; p_email: string }
        Returns: Json
      }
      lease_portal_preview: {
        Args: { p_session_hash: string; p_tenant: string }
        Returns: string
      }
      lease_portal_sign_out_tenant: {
        Args: { p_tenant: string }
        Returns: number
      }
      lease_portal_verify: {
        Args: { p_code: string; p_email: string; p_session_hash: string }
        Returns: Json
      }
      lease_rent_status: { Args: { p_tenant: string }; Returns: Json }
      lease_request: {
        Args: {
          p_action: string
          p_input?: Json
          p_tenant?: string
          p_token_hash: string
        }
        Returns: Json
      }
      lease_social_request: {
        Args: {
          p_action: string
          p_contact_name?: string
          p_contact_phone?: string
          p_date?: string
          p_end?: string
          p_event_name?: string
          p_guests?: number
          p_notes?: string
          p_start?: string
          p_token_hash: string
        }
        Returns: Json
      }
      lifecycle_moves_due: {
        Args: Record<PropertyKey, never>
        Returns: {
          booking_id: string
          from_lifecycle: string
          reason: string
          reservation_number: string
          to_lifecycle: string
        }[]
      }
      log_client_error: {
        Args: {
          p_message: string
          p_path?: string
          p_source: string
          p_stack?: string
          p_user_agent?: string
        }
        Returns: undefined
      }
      mark_lease_request_outside: {
        Args: { p_id: string; p_kind: string; p_state: string }
        Returns: undefined
      }
      next_monthly_send: {
        Args: { p_day: number; p_last_sent: string }
        Returns: string
      }
      normalize_event_type_slug: { Args: { p: string }; Returns: string }
      normalize_reservation_number: {
        Args: { p_value: string }
        Returns: string
      }
      persist_invoice_session: {
        Args: {
          p_card_fee_pct?: number
          p_expected_session: string
          p_fee: number
          p_fee_pct: number
          p_invoice_id: string
          p_session_id: string
          p_total: number
          p_url: string
        }
        Returns: boolean
      }
      populate_booking_revenue_items: {
        Args: { p_booking_id: string; p_is_historical?: boolean }
        Returns: undefined
      }
      populate_staff_payroll_items: {
        Args: { p_assignment_id: string; p_is_historical?: boolean }
        Returns: undefined
      }
      preview_lease_request_charge: {
        Args: {
          p_amount?: number
          p_hours?: number
          p_id: string
          p_kind: string
          p_no_charge?: boolean
        }
        Returns: Json
      }
      production_media_mark_purged: {
        Args: { p_booking_id: string; p_paths: string[] }
        Returns: number
      }
      production_media_overdue: {
        Args: { p_after?: string }
        Returns: {
          bookings: number
          files: number
          reservation_numbers: string[]
        }[]
      }
      production_media_purge_candidates: {
        Args: { p_grace?: string; p_limit?: number }
        Returns: {
          booking_id: string
          path: string
          size_bytes: number
        }[]
      }
      production_schedule_open: {
        Args: {
          p_email?: string
          p_reservation_number?: string
          p_token?: string
        }
        Returns: Json
      }
      production_schedule_save: {
        Args: { p_schedule: Json; p_submit?: boolean; p_token: string }
        Returns: Json
      }
      queue_tomorrow_push: { Args: { p_force?: boolean }; Returns: number }
      recompute_booking_readiness: {
        Args: { p_booking_id: string; p_source?: string }
        Returns: Json
      }
      recurring_month_occurrence: {
        Args: { p_day: number; p_month_start: string }
        Returns: string
      }
      register_push_device: {
        Args: {
          p_app_id: string
          p_environment: string
          p_platform: string
          p_token: string
        }
        Returns: undefined
      }
      reschedule_booking: {
        Args: {
          p_actor_id?: string
          p_booking_id: string
          p_new_date: string
          p_new_end_time?: string
          p_new_start_time?: string
          p_reason?: string
        }
        Returns: Json
      }
      reschedule_booking_releasing_lease: {
        Args: {
          p_actor_id: string
          p_booking_id: string
          p_new_date: string
          p_new_end_time: string
          p_new_start_time: string
          p_reason: string
          p_release_block_ids: string[]
        }
        Returns: Json
      }
      reserve_coupon_use: {
        Args: { p_booking_id: string; p_code: string }
        Returns: string
      }
      rotate_general_lease_link: {
        Args: { p_token_hash: string }
        Returns: string
      }
      rotate_lease_social_link: {
        Args: { p_tenant: string; p_token_hash: string }
        Returns: string
      }
      save_lease_request_copy: { Args: { p_changes: Json }; Returns: number }
      set_lease_rent_auto: {
        Args: { p_lease: string; p_on: boolean }
        Returns: undefined
      }
      set_recurring_day_of_month: {
        Args: { p_day: number; p_invoice_id: string }
        Returns: string
      }
      staff_get_paid_addons: {
        Args: { p_booking_id: string; p_staff_id: string }
        Returns: Json
      }
      staff_get_standalone_cleaning_report: {
        Args: { p_assignment_id: string; p_staff_id: string }
        Returns: Json
      }
      staff_mark_bar_contacted: {
        Args: { p_assignment_id: string; p_staff_id: string }
        Returns: Json
      }
      staff_queue_pending_notices: {
        Args: { p_force_digest?: boolean }
        Returns: Json
      }
      staff_respond_to_assignment: {
        Args: {
          p_assignment_id: string
          p_response: string
          p_staff_id: string
        }
        Returns: Json
      }
      staff_set_prep_check: {
        Args: { p_booking_id: string; p_done: boolean; p_item: string }
        Returns: Json
      }
      staff_set_production_review: {
        Args: {
          p_booking_id: string
          p_cost_per_hour: number
          p_decision: string
          p_reason: string
        }
        Returns: Json
      }
      staff_submit_cleaning_report: {
        Args: { p_booking_id: string; p_report: Json; p_staff_id: string }
        Returns: Json
      }
      staff_submit_standalone_cleaning_report: {
        Args: { p_assignment_id: string; p_report: Json; p_staff_id: string }
        Returns: Json
      }
      staff_unassign_self: {
        Args: { p_assignment_id: string; p_staff_id: string }
        Returns: Json
      }
      submit_guest_report: {
        Args: {
          p_booking_id: string
          p_report: Json
          p_reservation_number: string
          p_review?: Json
        }
        Returns: Json
      }
      swap_invoice_checkout_session: {
        Args: {
          p_card_fee_pct?: number
          p_expected_session: string
          p_fee: number
          p_fee_pct: number
          p_invoice_id: string
          p_pay_url: string
          p_session_id: string
          p_total: number
        }
        Returns: boolean
      }
      sweep_push_outbox: { Args: Record<PropertyKey, never>; Returns: boolean }
      transition_booking: {
        Args: {
          p_booking_id: string
          p_channel?: string
          p_expected_from?: string[]
          p_reason?: string
          p_to: string
        }
        Returns: Json
      }
      unregister_push_device: {
        Args: {
          p_app_id: string
          p_platform: string
          p_reason?: string
          p_token: string
        }
        Returns: boolean
      }
      unsubscribe_lead: { Args: { p_token: string }; Returns: Json }
      untracked_driver_license_objects: {
        Args: { p_limit?: number }
        Returns: {
          name: string
        }[]
      }
      validate_discount_code: {
        Args: { p_code: string }
        Returns: {
          applies_to: string
          applies_to_daily: boolean
          applies_to_hourly: boolean
          code: string
          discount_type: string
          discount_value: number
        }[]
      }
    }
    Enums: {
      app_role: "admin" | "staff"
      booking_origin: "website" | "internal" | "external"
      booking_status:
        | "pending_review"
        | "confirmed"
        | "cancelled"
        | "completed"
        | "needs_info"
        | "needs_payment"
        | "declined"
      booking_type: "hourly" | "daily"
      discount_type: "percentage" | "fixed_amount"
      package_type: "none" | "basic" | "led" | "workshop"
      payment_status:
        | "pending"
        | "deposit_paid"
        | "fully_paid"
        | "failed"
        | "refunded"
        | "invoiced"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "staff"],
      booking_origin: ["website", "internal", "external"],
      booking_status: [
        "pending_review",
        "confirmed",
        "cancelled",
        "completed",
        "needs_info",
        "needs_payment",
        "declined",
      ],
      booking_type: ["hourly", "daily"],
      discount_type: ["percentage", "fixed_amount"],
      package_type: ["none", "basic", "led", "workshop"],
      payment_status: [
        "pending",
        "deposit_paid",
        "fully_paid",
        "failed",
        "refunded",
        "invoiced",
      ],
    },
  },
} as const
