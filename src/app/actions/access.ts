'use server';

/**
 * Resolves a signup access key to a role on the server, so the keys never
 * ship in the browser bundle. Set TEACHER_ACCESS_KEY, STUDENT_ACCESS_KEY and
 * ALUMNI_ACCESS_KEY in the environment; the defaults keep existing demo keys
 * working until they are configured.
 */
export async function resolveAccessKey(
  accessKey: string
): Promise<{ ok: true; role: 'teacher' | 'student' | 'alumni' } | { ok: false; error: string }> {
  const key = (accessKey || '').trim();
  const teacherKey = process.env.TEACHER_ACCESS_KEY || 'teacher-secret-key';
  const studentKey = process.env.STUDENT_ACCESS_KEY || 'student-access-key';
  const alumniKey = process.env.ALUMNI_ACCESS_KEY || 'alumni-access-key';

  if (key && key === teacherKey) return { ok: true, role: 'teacher' };
  if (key && key === studentKey) return { ok: true, role: 'student' };
  if (key && key === alumniKey) return { ok: true, role: 'alumni' };
  return { ok: false, error: 'Invalid Access Key. Please ask your administrator.' };
}
