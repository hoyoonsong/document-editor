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
          subscription_tier: 'free' | 'premium' | 'enterprise'
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          organization_id: string | null
          drive_scope_granted_at: string | null
          style_corpus_updated_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id: string
          email?: string | null
          full_name?: string | null
          role?: 'user' | 'admin' | 'superadmin'
          subscription_tier?: 'free' | 'premium' | 'enterprise'
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          organization_id?: string | null
          drive_scope_granted_at?: string | null
          style_corpus_updated_at?: string | null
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
          source: string
          drive_file_id: string
          mime_type: string | null
          title: string | null
          excerpt_text: string
          total_chars: number
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          source?: string
          drive_file_id: string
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
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          document_id?: string | null
          provider: string
          feature: string
          approx_tokens?: number | null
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
    }
  }
}
