export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string
          email: string | null
          full_name: string | null
          role: 'user' | 'admin' | 'superadmin'
          subscription_tier: 'free' | 'plus' | 'premium' | 'max' | 'enterprise'
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          organization_id: string | null
          drive_scope_granted_at: string | null
          style_corpus_updated_at: string | null
          default_autofill_prompt: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id: string
          email?: string | null
          full_name?: string | null
          role?: 'user' | 'admin' | 'superadmin'
          subscription_tier?: 'free' | 'plus' | 'premium' | 'max' | 'enterprise'
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          organization_id?: string | null
          drive_scope_granted_at?: string | null
          style_corpus_updated_at?: string | null
          default_autofill_prompt?: string | null
        }
        Update: Partial<Database['public']['Tables']['profiles']['Insert']>
      }
      user_feature_permissions: {
        Row: {
          user_id: string
          ai_autofill_enabled: boolean
          ai_report_visible: boolean
          ai_agent_enabled: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          user_id: string
          ai_autofill_enabled?: boolean
          ai_report_visible?: boolean
          ai_agent_enabled?: boolean
        }
        Update: Partial<Database['public']['Tables']['user_feature_permissions']['Insert']>
      }
      documents: {
        Row: {
          id: string
          owner_id: string
          title: string
          content_generation: number
          share_code: string | null
          link_access: 'restricted' | 'link_view' | 'link_edit'
          created_at: string
          updated_at: string
          storage_revision: number
          doc_plaintext: string | null
          doc_body_json: Json | null
          workspace_json: Json | null
          text_sync_revision: number
          deleted_at: string | null
          revision_head: number
          revision_checkpoint: number
          autofill_context_prompt: string | null
          autofill_style_sample_id: string | null
        }
        Insert: {
          id?: string
          owner_id: string
          title?: string
          content_generation?: number
          share_code?: string | null
          link_access?: 'restricted' | 'link_view' | 'link_edit'
          workspace_json?: Json | null
        }
        Update: Partial<Database['public']['Tables']['documents']['Insert']>
      }
      document_members: {
        Row: {
          id: string
          document_id: string
          user_id: string
          role: 'viewer' | 'commenter' | 'editor'
          invited_by: string | null
          created_at: string
        }
        Insert: {
          id?: string
          document_id: string
          user_id: string
          role: 'viewer' | 'commenter' | 'editor'
          invited_by?: string | null
        }
        Update: Partial<
          Database['public']['Tables']['document_members']['Insert']
        >
      }
      document_flagged_events: {
        Row: {
          id: string
          document_id: string
          user_id: string
          kind: string
          payload: Json | null
          source_page_url: string | null
          created_at: string
        }
        Insert: {
          id?: string
          document_id: string
          user_id: string
          kind: string
          payload?: Json | null
          source_page_url?: string | null
          created_at?: string
        }
        Update: Partial<
          Database['public']['Tables']['document_flagged_events']['Insert']
        >
      }
      document_agent_messages: {
        Row: {
          id: string
          document_id: string
          user_id: string
          session_id: string
          role: 'user' | 'assistant'
          content: string
          tool_calls: Json | null
          model: string | null
          workspace_tab_id: string | null
          created_at: string
        }
        Insert: {
          id?: string
          document_id: string
          user_id: string
          session_id: string
          role: 'user' | 'assistant'
          content?: string
          tool_calls?: Json | null
          model?: string | null
          workspace_tab_id?: string | null
        }
        Update: Partial<
          Database['public']['Tables']['document_agent_messages']['Insert']
        >
      }
      edit_operations: {
        Row: {
          id: string
          document_id: string
          user_id: string
          session_id: string
          seq: number
          occurred_at: string
          origin: string
          steps_json: Json | null
          meta: Json | null
        }
        Insert: {
          id?: string
          document_id: string
          user_id: string
          session_id: string
          seq: number
          occurred_at?: string
          origin: string
          steps_json?: Json | null
          meta?: Json | null
        }
        Update: Partial<Database['public']['Tables']['edit_operations']['Insert']>
      }
      writing_style_samples: {
        Row: {
          id: string
          user_id: string
          source: 'google_drive' | 'manual' | 'document'
          drive_file_id: string | null
          document_id: string | null
          mime_type: string | null
          title: string | null
          excerpt_text: string
          total_chars: number
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          source?: 'google_drive' | 'manual' | 'document'
          drive_file_id?: string | null
          document_id?: string | null
          mime_type?: string | null
          title?: string | null
          excerpt_text: string
          total_chars?: number
        }
        Update: Partial<
          Database['public']['Tables']['writing_style_samples']['Insert']
        >
      }
      ai_usage_events: {
        Row: {
          id: string
          user_id: string
          document_id: string | null
          provider: string
          feature: string
          approx_tokens: number | null
          workspace_tab_id: string | null
          accepted_text: string | null
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          document_id?: string | null
          provider: string
          feature: string
          approx_tokens?: number | null
          workspace_tab_id?: string | null
          accepted_text?: string | null
        }
        Update: Partial<Database['public']['Tables']['ai_usage_events']['Insert']>
      }
      organizations: {
        Row: {
          id: string
          name: string
          billing_contact_email: string | null
          seat_limit: number | null
          subscription_status: string | null
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          created_at: string
        }
        Insert: {
          id?: string
          name?: string
          billing_contact_email?: string | null
          seat_limit?: number | null
          subscription_status?: string | null
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
        }
        Update: Partial<Database['public']['Tables']['organizations']['Insert']>
      }
      organization_members: {
        Row: {
          id: string
          org_id: string
          user_id: string
          role: 'admin' | 'student'
          created_at: string
        }
        Insert: {
          id?: string
          org_id: string
          user_id: string
          role: 'admin' | 'student'
        }
        Update: Partial<
          Database['public']['Tables']['organization_members']['Insert']
        >
      }
      organization_invites: {
        Row: {
          id: string
          org_id: string
          email: string
          role: 'admin' | 'student'
          invited_by: string | null
          created_at: string
        }
        Insert: {
          id?: string
          org_id: string
          email: string
          role: 'admin' | 'student'
          invited_by?: string | null
        }
        Update: Partial<
          Database['public']['Tables']['organization_invites']['Insert']
        >
      }
      document_revisions: {
        Row: {
          document_id: string
          revision: number
          kind: 'checkpoint' | 'delta'
          parent_revision: number
          patch_json: Json | null
          body_hash: string | null
          preview_text: string | null
          storage_path: string | null
          byte_size: number
          display_name: string | null
          is_named: boolean
          checkpoint_body: Json | null
          created_by: string
          created_at: string
        }
        Insert: {
          document_id: string
          revision: number
          kind: 'checkpoint' | 'delta'
          parent_revision?: number
          patch_json?: Json | null
          body_hash?: string | null
          preview_text?: string | null
          storage_path?: string | null
          byte_size?: number
          display_name?: string | null
          is_named?: boolean
          checkpoint_body?: Json | null
          created_by: string
        }
        Update: Partial<
          Database['public']['Tables']['document_revisions']['Insert']
        >
      }
      document_snapshots: {
        Row: {
          id: string
          document_id: string
          storage_revision: number
          text_sync_revision: number | null
          title: string | null
          body_json: Json | null
          created_by: string
          created_at: string
        }
        Insert: {
          id?: string
          document_id: string
          storage_revision: number
          text_sync_revision?: number | null
          title?: string | null
          body_json?: Json | null
          created_by: string
        }
        Update: Partial<
          Database['public']['Tables']['document_snapshots']['Insert']
        >
      }
    }
    Functions: {
      sync_document_body_json: {
        Args: {
          p_document_id: string
          p_body: Json
        }
        Returns: number
      }
      sync_document_plaintext: {
        Args: {
          p_document_id: string
          p_plaintext: string
        }
        Returns: number
      }
      touch_document_storage: {
        Args: {
          p_document_id: string
          p_body?: Json | null
        }
        Returns: Json
      }
      list_document_members: {
        Args: { p_document_id: string }
        Returns: {
          member_id: string
          user_id: string
          role: string
          email: string | null
          full_name: string | null
          created_at: string
        }[]
      }
      school_org_self_create: {
        Args: { p_name?: string }
        Returns: string
      }
      school_org_invite_members: {
        Args: { p_org_id: string; p_invites: Json }
        Returns: number
      }
      school_org_remove_invites: {
        Args: { p_org_id: string; p_emails: string[] }
        Returns: number
      }
      school_org_list_people: {
        Args: { p_org_id: string }
        Returns: {
          email: string
          role: string
          status: string
        }[]
      }
      school_org_accept_invite: {
        Args: Record<string, never>
        Returns: string | null
      }
      school_org_seat_summary: {
        Args: { p_org_id: string }
        Returns: {
          member_count: number
          invite_count: number
          seat_count: number
        }[]
      }
      school_org_set_member_role: {
        Args: { p_org_id: string; p_user_id: string; p_role: string }
        Returns: undefined
      }
      invite_document_member: {
        Args: {
          p_document_id: string
          p_email: string
          p_role?: string
        }
        Returns: string
      }
      remove_document_member: {
        Args: {
          p_document_id: string
          p_member_user_id: string
        }
        Returns: void
      }
      update_document_sharing: {
        Args: {
          p_document_id: string
          p_link_access: string
        }
        Returns: Json
      }
      resolve_document_share_code: {
        Args: { p_share_code: string }
        Returns: string
      }
      create_user_document: {
        Args: { p_title?: string }
        Returns: string
      }
      soft_delete_document: {
        Args: { p_document_id: string }
        Returns: void
      }
      restore_document: {
        Args: { p_document_id: string }
        Returns: void
      }
      purge_expired_deleted_documents: {
        Args: Record<string, never>
        Returns: number
      }
      record_document_snapshot: {
        Args: {
          p_document_id: string
          p_storage_revision: number
          p_text_sync_revision?: number | null
          p_title?: string | null
          p_body?: Json | null
        }
        Returns: string
      }
      append_document_revision_delta: {
        Args: {
          p_document_id: string
          p_base_revision: number
          p_patch: Json
          p_body_hash: string
          p_byte_size?: number
        }
        Returns: number
      }
      record_document_revision_checkpoint: {
        Args: {
          p_document_id: string
          p_body_hash: string
          p_preview_text?: string | null
          p_storage_path?: string | null
          p_byte_size?: number
          p_max_checkpoints?: number
          p_min_interval_seconds?: number
          p_checkpoint_body?: Json | null
        }
        Returns: number
      }
      get_document_revision_checkpoint_body: {
        Args: { p_document_id: string; p_revision: number }
        Returns: Json
      }
      list_document_revision_checkpoints: {
        Args: {
          p_document_id: string
          p_limit?: number
          p_named_only?: boolean
        }
        Returns: {
          revision: number
          body_hash: string | null
          preview_text: string | null
          storage_path: string | null
          byte_size: number
          display_name: string | null
          is_named: boolean
          created_at: string
        }[]
      }
      name_document_revision: {
        Args: {
          p_document_id: string
          p_revision: number
          p_display_name: string
        }
        Returns: void
      }
      list_document_revision_deltas: {
        Args: {
          p_document_id: string
          p_after_revision: number
          p_through_revision: number
        }
        Returns: {
          revision: number
          parent_revision: number
          patch_json: Json | null
          body_hash: string | null
          byte_size: number
          created_at: string
        }[]
      }
      check_autofill_quota: {
        Args: { p_user_id: string }
        Returns: {
          allowed: boolean
          used_this_month: number
          monthly_limit: number
          remaining: number
        }[]
      }
      check_agent_quota: {
        Args: { p_user_id: string }
        Returns: {
          allowed: boolean
          used_this_month: number
          monthly_limit: number
          remaining: number
        }[]
      }
      autofill_monthly_limit: {
        Args: { p_tier: string }
        Returns: number
      }
      agent_monthly_unit_limit: {
        Args: { p_tier: string }
        Returns: number
      }
      agent_usage_units: {
        Args: { p_approx_tokens: number }
        Returns: number
      }
    }
  }
}
