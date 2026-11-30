import type {
  AdminUserDto,
  AdminVideoDto,
  AgendaItemDto,
  ApproveRegistrationBody,
  HistoryEntryDto,
  AssignmentDto,
  CreateAssignmentBody,
  DownloadDto,
  FileUploadDto,
  GradeBody,
  StartFileUploadBody,
  SubmissionDto,
  SubmissionRowDto,
  UpdateAssignmentBody,
  CompleteUploadBody,
  CreatePackBody,
  CourseDetailDto,
  CourseDto,
  CreateCourseBody,
  EnrolmentDto,
  InviteUserBody,
  LessonDto,
  PackDto,
  PageMeta,
  PartUrlsDto,
  PublicCatalogueDto,
  RegisterBody,
  RegistrationDto,
  RegistrationOptionsDto,
  PlaybackDto,
  Role,
  SecondFactor,
  StartUploadBody,
  TeacherApplicationBody,
  UpdateCourseBody,
  UpdatePackBody,
  UpdateUserBody,
  UpdateVideoBody,
  UploadSessionDto,
  UserDto,
} from './types.ts';
import { request, requestEnvelope } from './client.ts';

export type Page<T> = { items: T[]; meta: PageMeta };

async function page<T>(
  path: string,
  query: Record<string, string | number | undefined>,
): Promise<Page<T>> {
  const envelope = await requestEnvelope<T[]>(path, { query });
  return { items: envelope.data, meta: envelope.meta as PageMeta };
}

// Authentication ------------------------------------------------------------

export type SessionState =
  | { authenticated: false; mfaPending?: boolean }
  | { authenticated: true; user: UserDto; csrfToken: string };

export const auth = {
  session: () => request<SessionState>('/auth/session', { expectAnonymous: true }),
  login: (email: string, password: string) =>
    request<{ mfaRequired: true } | { mfaRequired: false; user: UserDto; csrfToken: string }>(
      '/auth/login',
      { method: 'POST', body: { email, password }, expectAnonymous: true },
    ),
  verifyMfa: (factor: SecondFactor) =>
    request<{ csrfToken: string }>('/auth/mfa/verify', {
      method: 'POST',
      body: factor,
      expectAnonymous: true,
    }),
  logout: () => request<void>('/auth/logout', { method: 'POST', expectAnonymous: true }),
  register: (body: Omit<RegisterBody, 'courseIds'> & { courseIds?: string[] }) =>
    request<{ message: string }>('/auth/register', {
      method: 'POST',
      body,
      expectAnonymous: true,
    }),
  forgotPassword: (email: string) =>
    request<{ message: string }>('/auth/forgot-password', {
      method: 'POST',
      body: { email },
      expectAnonymous: true,
    }),
  resetPassword: (token: string, password: string) =>
    request<{ message: string }>('/auth/reset-password', {
      method: 'POST',
      body: { token, password },
      expectAnonymous: true,
    }),
  acceptInvitation: (token: string, password: string) =>
    request<{ message: string }>('/auth/accept-invitation', {
      method: 'POST',
      body: { token, password },
      expectAnonymous: true,
    }),
  verifyEmail: (token: string) =>
    request<{ verified: boolean }>('/auth/verify-email', {
      method: 'POST',
      body: { token },
      expectAnonymous: true,
    }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ csrfToken: string }>('/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    }),
  mfaSetup: (password: string) =>
    request<{ secret: string; otpauthUri: string }>('/auth/mfa/setup', {
      method: 'POST',
      body: { password },
    }),
  mfaEnable: (code: string) =>
    request<{ recoveryCodes: string[]; csrfToken: string }>('/auth/mfa/enable', {
      method: 'POST',
      body: { code },
    }),
  mfaDisable: (password: string, code: string) =>
    request<void>('/auth/mfa/disable', { method: 'POST', body: { password, code } }),
};

// Courses and lessons -------------------------------------------------------

export const courses = {
  list: (query: { page?: number; status?: 'ACTIVE' | 'ARCHIVED' } = {}) =>
    page<CourseDto>('/courses', { pageSize: 50, ...query }),
  get: (id: string) => request<CourseDetailDto>(`/courses/${id}`),
  create: (body: Partial<CreateCourseBody> & { title: string }) =>
    request<CourseDto>('/courses', { method: 'POST', body }),
  update: (id: string, body: UpdateCourseBody) =>
    request<CourseDto>(`/courses/${id}`, { method: 'PATCH', body }),
  setTeachers: (id: string, teacherIds: string[]) =>
    request<CourseDto>(`/courses/${id}/teachers`, { method: 'PUT', body: { teacherIds } }),
  enrolments: (id: string, pageNumber = 1) =>
    page<EnrolmentDto>(`/courses/${id}/enrolments`, { page: pageNumber, pageSize: 50 }),
  enrol: (id: string, userIds: string[]) =>
    request<unknown>(`/courses/${id}/enrolments`, { method: 'POST', body: { userIds } }),
  unenrol: (id: string, userId: string) =>
    request<void>(`/courses/${id}/enrolments/${userId}`, { method: 'DELETE' }),
  addLesson: (id: string, title: string, description = '') =>
    request<LessonDto>(`/courses/${id}/lessons`, {
      method: 'POST',
      body: { title, description },
    }),
  reorder: (id: string, videoIds: string[]) =>
    request<unknown>(`/courses/${id}/lessons/order`, { method: 'PUT', body: { videoIds } }),
};

export const videos = {
  get: (id: string) => request<AdminVideoDto>(`/videos/${id}`),
  update: (id: string, body: UpdateVideoBody) =>
    request<AdminVideoDto>(`/videos/${id}`, { method: 'PATCH', body }),
  publish: (id: string) =>
    request<AdminVideoDto>(`/videos/${id}/publish`, { method: 'POST', body: {} }),
  unpublish: (id: string) =>
    request<AdminVideoDto>(`/videos/${id}/unpublish`, { method: 'POST', body: {} }),
  playback: (id: string) => request<PlaybackDto>(`/videos/${id}/playback`),
  saveProgress: (id: string, positionSeconds: number) =>
    request<unknown>(`/videos/${id}/progress`, { method: 'PUT', body: { positionSeconds } }),
};

export const uploads = {
  start: (videoId: string, body: StartUploadBody) =>
    request<UploadSessionDto>(`/admin/videos/${videoId}/upload`, { method: 'POST', body }),
  partUrls: (videoId: string, partNumbers: number[]) =>
    request<PartUrlsDto>(`/admin/videos/${videoId}/upload/part-urls`, {
      method: 'POST',
      body: { partNumbers },
    }),
  complete: (videoId: string, body: CompleteUploadBody) =>
    request<unknown>(`/admin/videos/${videoId}/upload/complete`, { method: 'POST', body }),
  abort: (videoId: string) =>
    request<unknown>(`/admin/videos/${videoId}/upload/abort`, { method: 'POST' }),
};

// Administration ------------------------------------------------------------

export const adminUsers = {
  list: (query: { page?: number; role?: Role; status?: string; q?: string } = {}) =>
    page<AdminUserDto>('/admin/users', { pageSize: 50, ...query }),
  invite: (body: InviteUserBody) => request<AdminUserDto>('/admin/users', { method: 'POST', body }),
  update: (id: string, body: UpdateUserBody) =>
    request<AdminUserDto>(`/admin/users/${id}`, { method: 'PATCH', body }),
  resendInvitation: (id: string) =>
    request<unknown>(`/admin/users/${id}/invitation`, { method: 'POST' }),
};

// Sign-up and review (ADR-053) ------------------------------------------------

export const signup = {
  options: () =>
    request<RegistrationOptionsDto>('/registrations/options', { expectAnonymous: true }),
  catalogue: () => request<PublicCatalogueDto>('/catalogue', { expectAnonymous: true }),
  applyToTeach: (body: TeacherApplicationBody) =>
    request<{ message: string }>('/teacher-applications', {
      method: 'POST',
      body,
      expectAnonymous: true,
    }),
};

export const registrations = {
  list: (query: { kind: 'STUDENT' | 'TEACHER'; status: string; page?: number }) =>
    page<RegistrationDto>('/admin/registrations', { pageSize: 50, ...query }),
  approve: (id: string, body: ApproveRegistrationBody = {}) =>
    request<{ message: string }>(`/admin/registrations/${id}/approve`, { method: 'POST', body }),
  reject: (id: string, reason: string) =>
    request<{ message: string }>(`/admin/registrations/${id}/reject`, {
      method: 'POST',
      body: { reason },
    }),
};

export const packs = {
  list: () => request<PackDto[]>('/admin/packs'),
  create: (body: CreatePackBody) => request<PackDto>('/admin/packs', { method: 'POST', body }),
  update: (id: string, body: UpdatePackBody) =>
    request<PackDto>(`/admin/packs/${id}`, { method: 'PATCH', body }),
};

// Coursework (ADR-054) ----------------------------------------------------------

export const coursework = {
  agenda: (from: Date, to: Date) =>
    request<AgendaItemDto[]>('/users/me/agenda', {
      query: { from: from.toISOString(), to: to.toISOString() },
    }),
  list: (courseId: string) => request<AssignmentDto[]>(`/courses/${courseId}/assignments`),
  create: (
    courseId: string,
    body: Omit<CreateAssignmentBody, 'instructions' | 'maxMark'> &
      Partial<Pick<CreateAssignmentBody, 'instructions' | 'maxMark'>>,
  ) => request<AssignmentDto>(`/courses/${courseId}/assignments`, { method: 'POST', body }),
  get: (id: string) => request<AssignmentDto>(`/assignments/${id}`),
  update: (id: string, body: UpdateAssignmentBody) =>
    request<AssignmentDto>(`/assignments/${id}`, { method: 'PATCH', body }),
  remove: (id: string) => request<void>(`/assignments/${id}`, { method: 'DELETE' }),
  startUpload: (id: string, body: StartFileUploadBody) =>
    request<FileUploadDto>(`/assignments/${id}/files`, { method: 'POST', body }),
  submit: (id: string, fileIds: string[], comment: string) =>
    request<SubmissionDto>(`/assignments/${id}/submission`, {
      method: 'PUT',
      body: { fileIds, comment },
    }),
  submissions: (id: string) => request<SubmissionRowDto[]>(`/assignments/${id}/submissions`),
  grade: (submissionId: string, body: GradeBody) =>
    request<SubmissionDto>(`/submissions/${submissionId}/grade`, { method: 'PUT', body }),
  download: (fileId: string) => request<DownloadDto>(`/coursework-files/${fileId}/download`),
};

export const library = {
  history: (pageSize = 6) => page<HistoryEntryDto>('/users/me/history', { pageSize }),
};
