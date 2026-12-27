import { createClient } from '@/lib/supabase/server'

export async function getUsersAndInvites() {
  const supabase = await createClient()
  const [users, invites, employees] = await Promise.all([
    supabase
      .from('users')
      .select('id,name,email,phone,role,active,created_at,updated_at')
      .order('name'),
    supabase
      .from('user_invites')
      .select('id,role,created_at,expires_at,used_at,used_by,revoked_at')
      .order('created_at', { ascending: false })
      .limit(20),
    supabase.from('payroll_employees').select('id,name,hourly_rate_cents,active,updated_at,clock_user_id').order('name'),
  ])
  if (users.error) throw users.error
  if (invites.error) throw invites.error
  if (employees.error) throw employees.error
  return { users: users.data ?? [], invites: invites.data ?? [], employees: employees.data ?? [] }
}

