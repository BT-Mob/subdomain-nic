export interface LocalUser {
  id: number;
  nickname: string | null;
  avatar_url: string | null;
  email: string | null;
  email_verified: number;
  points: number;
  status: string;
  invite_code: string;
  invited_by: number | null;
  created_at: string;
  last_login_at: string | null;
}
