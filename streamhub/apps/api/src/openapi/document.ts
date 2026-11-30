import {
  acceptInvitationBodySchema,
  adminUserDtoSchema,
  adminUsersQuerySchema,
  courseDetailDtoSchema,
  courseDtoSchema,
  coursesQuerySchema,
  createCourseBodySchema,
  createLessonBodySchema,
  enrolmentDtoSchema,
  enrolStudentsBodySchema,
  inviteUserBodySchema,
  lessonDtoSchema,
  reorderLessonsBodySchema,
  setCourseTeachersBodySchema,
  updateCourseBodySchema,
  updateUserBodySchema,
  adminVideoDtoSchema,
  adminVideosQuerySchema,
  auditLogDtoSchema,
  auditLogsQuerySchema,
  catalogueQuerySchema,
  catalogueVideoDtoSchema,
  categoryDtoSchema,
  createCategoryBodySchema,
  createVideoBodySchema,
  pageMetaSchema,
  updateCategoryBodySchema,
  updateVideoBodySchema,
  changePasswordBodySchema,
  deactivateAccountBodySchema,
  emailOnlyBodySchema,
  loginBodySchema,
  mfaDisableBodySchema,
  mfaEnableBodySchema,
  mfaRecoveryCodesBodySchema,
  mfaSetupBodySchema,
  mfaVerifyBodySchema,
  registerBodySchema,
  resetPasswordBodySchema,
  sessionDtoSchema,
  updateProfileBodySchema,
  userDtoSchema,
  verifyEmailBodySchema,
  completeUploadBodySchema,
  partUrlsDtoSchema,
  startUploadBodySchema,
  uploadDtoSchema,
  uploadPartUrlsBodySchema,
  uploadSessionDtoSchema,
  favouriteDtoSchema,
  paginationQuerySchema,
  historyEntryDtoSchema,
  playbackDtoSchema,
  progressBodySchema,
  approveRegistrationBodySchema,
  assignmentDtoSchema,
  createAssignmentBodySchema,
  downloadDtoSchema,
  fileUploadDtoSchema,
  gradeBodySchema,
  startFileUploadBodySchema,
  submissionDtoSchema,
  submissionRowDtoSchema,
  submitBodySchema,
  updateAssignmentBodySchema,
  createPackBodySchema,
  packDtoSchema,
  publicCatalogueDtoSchema,
  registrationDtoSchema,
  registrationOptionsDtoSchema,
  registrationsQuerySchema,
  rejectRegistrationBodySchema,
  teacherApplicationBodySchema,
  updatePackBodySchema,
} from '@streamhub/contracts';
import { z } from 'zod';

/**
 * OpenAPI 3.1 document. Component schemas are generated from the same Zod
 * schemas the API uses for validation (z.toJSONSchema), so documentation and
 * enforcement cannot drift apart. Each module adds its paths here.
 */
const ErrorBody = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
    details: z.unknown().optional(),
  }),
});

const DependencyStatus = z.object({
  name: z.string().meta({ example: 'mongodb' }),
  status: z.enum(['up', 'down']),
  latencyMs: z.number().int(),
});

const ReadinessReport = z.object({
  status: z.enum(['ready', 'not_ready']),
  draining: z.boolean(),
  dependencies: z.array(DependencyStatus),
});

const ApiInfo = z.object({
  data: z.object({
    name: z.string(),
    version: z.string(),
    apiVersion: z.literal('v1'),
    docs: z.string().nullable(),
  }),
});

/**
 * JSON Schema for a Zod schema. Request bodies are described as the client
 * sends them (io: 'input'), before normalising transforms such as removing
 * the dash from a recovery code.
 */
function schema(s: z.ZodType, io: 'input' | 'output' = 'output'): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(s, { target: 'draft-2020-12', io });
  return rest;
}
const body = (s: z.ZodType) => schema(s, 'input');

const REQUEST_ID = '9a1c0f5e-6f7e-4a1b-9a53-2a6b8e3d2f10';

/** A documented error response with a realistic example for each status. */
function errorResponse(description: string, code: string, message: string, details?: unknown) {
  return {
    description,
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/ErrorBody' },
        example: {
          error: { code, message, requestId: REQUEST_ID, ...(details ? { details } : {}) },
        },
      },
    },
  };
}

const json = (name: string) => ({
  'application/json': { schema: { $ref: `#/components/schemas/${name}` } },
});
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const dataOf = (inner: object) => ({
  'application/json': {
    schema: { type: 'object', properties: { data: inner }, required: ['data'] },
  },
});
const message = (example: string) =>
  dataOf({ type: 'object', properties: { message: { type: 'string', example } } });
const authenticated = [{ sessionCookie: [], csrfToken: [] }];
const sessionOnly = [{ sessionCookie: [] }];
const errors = (...statuses: string[]) =>
  Object.fromEntries(
    statuses.map((status) => [status, { $ref: `#/components/responses/E${status}` }]),
  );
const ACCEPTED = 'If an account exists for this email, we have sent instructions to it.';

/** Query parameters generated from a request schema, so docs and validation agree. */
function queryParams(s: z.ZodType) {
  const json = schema(s, 'input') as { properties?: Record<string, object> };
  return Object.entries(json.properties ?? {}).map(([name, prop]) => ({
    name,
    in: 'query',
    required: false,
    schema: prop,
  }));
}
const idParam = {
  name: 'id',
  in: 'path',
  required: true,
  schema: { type: 'string', pattern: '^[a-f0-9]{24}$' },
};
const pageOf = (name: string) => ({
  'application/json': {
    schema: {
      type: 'object',
      properties: { data: { type: 'array', items: ref(name) }, meta: ref('PageMeta') },
      required: ['data', 'meta'],
    },
  },
});
const INVALID_TRANSITION = errorResponse(
  'The video is not in a state that allows this change',
  'INVALID_TRANSITION',
  'This status change is not allowed',
  { to: 'PUBLISHED', publicationStatus: 'DRAFT', processingStatus: 'PROCESSING' },
);
const UPLOAD_NOT_ACTIVE = errorResponse(
  'The upload already finished, failed or was cancelled',
  'UPLOAD_NOT_ACTIVE',
  'This upload is no longer in progress',
  { status: 'COMPLETED' },
);
const UPLOAD_EXPIRED = errorResponse(
  'The upload passed its deadline',
  'UPLOAD_EXPIRED',
  'This upload has expired; create a new video to try again',
);

function videoTransition(summary: string, description: string) {
  return {
    post: {
      tags: ['videos'],
      summary,
      description,
      security: authenticated,
      parameters: [idParam],
      responses: {
        '200': { description: 'Updated video', content: dataOf(ref('AdminVideoDto')) },
        '409': INVALID_TRANSITION,
        ...errors('400', '401', '403', '404'),
      },
    },
  };
}

export function buildOpenApiDocument(version: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'StreamHub API',
      version,
      description: [
        'REST API for StreamHub. Endpoints under /api/v1 return `{ data }` on success and `{ error }` on failure; every response carries `X-Request-Id`.',
        '',
        '**Trying authenticated endpoints here:** run `POST /api/v1/auth/login`, copy `csrfToken` from the response, click **Authorize** and paste it into `csrfToken`. The session cookie is sent by the browser automatically.',
      ].join('\n'),
    },
    servers: [{ url: '/' }],
    tags: [
      { name: 'health', description: 'Liveness and readiness probes' },
      { name: 'meta', description: 'API information' },
      {
        name: 'auth',
        description: 'Registration, login, sessions, email verification and passwords',
      },
      { name: 'users', description: 'The signed-in user' },
      {
        name: 'mfa',
        description:
          'Two-factor authentication (TOTP authenticator apps). Enrolment is for administrators.',
      },
      {
        name: 'courses',
        description:
          'Courses (ADR-049): students see the courses they are enrolled in; teachers manage their courses’ lessons; administrators create courses, assign teachers and enrol students.',
      },
      {
        name: 'accounts',
        description:
          'Account administration: invitations, roles and status. Staff are invited; with a staff domain set, they sign in with an address on it (ADR-053).',
      },
      {
        name: 'coursework',
        description:
          'Assignments, submissions and grading (ADR-054). Course teachers and admins set and grade work; enrolled students see published assignments and hand in their own. Files go straight to storage with a pre-signed PUT and are checked (size and first bytes) when attached.',
      },
      {
        name: 'sign-up',
        description:
          'Public catalogue, student sign-up review and teacher applications (ADR-053). Supervisors and admins review students; admins review teachers and manage packs.',
      },
      { name: 'categories', description: 'Subjects (categories), managed by administrators' },
      {
        name: 'videos',
        description:
          'The catalogue for signed-in users, and video management for administrators. Status rules: publishing requires processing READY; see the error details of INVALID_TRANSITION.',
      },
      { name: 'admin', description: 'Administration: all videos, audit logs' },
      {
        name: 'library',
        description:
          'Playback (signed media URLs), watch progress and history, favourites. Storage serves the bytes, including range requests.',
      },
      {
        name: 'uploads',
        description:
          'Direct-to-storage multipart uploads: start, PUT each part to its pre-signed URL (keep the ETag response header), then complete.',
      },
    ],
    paths: {
      '/health/live': {
        get: {
          tags: ['health'],
          summary: 'Liveness probe',
          description: 'Returns 200 while the process is running. Does not check dependencies.',
          responses: {
            '200': {
              description: 'Process is alive',
              content: { 'application/json': { example: { status: 'ok' } } },
            },
          },
        },
      },
      '/health/ready': {
        get: {
          tags: ['health'],
          summary: 'Readiness probe',
          description:
            'Checks MongoDB and Redis. Returns 503 if any is down or the instance is shutting down.',
          responses: {
            '200': { description: 'Ready to receive traffic', content: json('ReadinessReport') },
            '503': { description: 'Not ready', content: json('ReadinessReport') },
          },
        },
      },
      '/api/v1': {
        get: {
          tags: ['meta'],
          summary: 'API information',
          responses: { '200': { description: 'API name and version', content: json('ApiInfo') } },
        },
      },
      '/api/v1/auth/session': {
        get: {
          tags: ['auth'],
          summary: 'Current session',
          description:
            'Returns `authenticated: false` (plus `mfaPending: true` while a sign-in waits for its second factor), or the user and the CSRF token for this session.',
          responses: { '200': { description: 'Session state' } },
        },
      },
      '/api/v1/auth/register': {
        post: {
          tags: ['auth'],
          summary: 'Register',
          description:
            'Only when public sign-up is on (AUTH_PUBLIC_REGISTRATION); otherwise 403 REGISTRATION_CLOSED, since accounts come from invitations (ADR-049). Always 202 with the same body, whether or not the email is already registered (no account enumeration). New accounts receive a verification email; an existing owner receives a notice instead. With sign-up approval on (AUTH_SIGNUP_APPROVAL), the body must name a pack or courses, the account is PENDING, and a supervisor or admin approves it (ADR-053). With Turnstile configured, turnstileToken is required (400 BOT_CHECK_FAILED).',
          requestBody: { required: true, content: json('RegisterBody') },
          responses: {
            '202': {
              description: 'Accepted',
              content: message(
                'If this email can be registered, you will receive a verification email shortly.',
              ),
            },
            ...errors('400', '403', '429', '503'),
          },
        },
      },
      '/api/v1/auth/accept-invitation': {
        post: {
          tags: ['auth'],
          summary: 'Accept an invitation',
          description:
            'Sets the password of an invited account with the single-use token from the invitation email (the part after `#token=`). The account becomes active and its email counts as verified; then sign in.',
          requestBody: { required: true, content: json('AcceptInvitationBody') },
          responses: {
            '200': {
              description: 'Account activated',
              content: message('Your account is ready. Please sign in.'),
            },
            '400': errorResponse(
              'Invalid or expired token, or a weak password',
              'INVALID_TOKEN',
              'This link is invalid or has expired. Please request a new one.',
            ),
            ...errors('429'),
          },
        },
      },
      '/api/v1/auth/verify-email': {
        post: {
          tags: ['auth'],
          summary: 'Verify email address',
          description:
            'Consumes the single-use token from the verification email (the part after `#token=`).',
          requestBody: { required: true, content: json('VerifyEmailBody') },
          responses: {
            '200': {
              description: 'Verified',
              content: dataOf({ type: 'object', properties: { verified: { const: true } } }),
            },
            '400': errorResponse(
              'Invalid or expired token',
              'INVALID_TOKEN',
              'This link is invalid or has expired. Please request a new one.',
            ),
          },
        },
      },
      '/api/v1/auth/resend-verification': {
        post: {
          tags: ['auth'],
          summary: 'Resend the verification email',
          description: 'Always 202 with the same body. At most a few emails per address per hour.',
          requestBody: { required: true, content: json('EmailOnlyBody') },
          responses: {
            '202': { description: 'Accepted', content: message(ACCEPTED) },
            ...errors('400', '429'),
          },
        },
      },
      '/api/v1/auth/forgot-password': {
        post: {
          tags: ['auth'],
          summary: 'Request a password reset email',
          description:
            'Always 202 with the same body and timing, whether or not the account exists.',
          requestBody: { required: true, content: json('EmailOnlyBody') },
          responses: {
            '202': { description: 'Accepted', content: message(ACCEPTED) },
            ...errors('400', '429'),
          },
        },
      },
      '/api/v1/auth/reset-password': {
        post: {
          tags: ['auth'],
          summary: 'Set a new password with a reset token',
          description: 'Single-use token from the email. Signs out every session of the account.',
          requestBody: { required: true, content: json('ResetPasswordBody') },
          responses: {
            '200': {
              description: 'Password changed',
              content: message('Your password has been changed. Please sign in.'),
            },
            '400': errorResponse(
              'Invalid token or weak password',
              'INVALID_TOKEN',
              'This link is invalid or has expired. Please request a new one.',
            ),
          },
        },
      },
      '/api/v1/auth/login': {
        post: {
          tags: ['auth'],
          summary: 'Log in',
          description:
            'Starts a new session (new session ID) and returns the CSRF token to send as `X-CSRF-Token` on later state-changing requests. Unknown email and wrong password give the same 401. Throttled per IP and per email.',
          requestBody: { required: true, content: json('LoginBody') },
          responses: {
            '200': {
              description:
                'Signed in (`mfaRequired: false`), or password accepted and a second factor is needed (`mfaRequired: true`, continue with `POST /auth/mfa/verify`)',
              content: dataOf({
                oneOf: [
                  {
                    type: 'object',
                    properties: {
                      mfaRequired: { const: false },
                      user: ref('UserDto'),
                      csrfToken: { type: 'string' },
                    },
                  },
                  { type: 'object', properties: { mfaRequired: { const: true } } },
                ],
              }),
            },
            '401': errorResponse(
              'Wrong email or password',
              'INVALID_CREDENTIALS',
              'Invalid email or password',
            ),
            '403': errorResponse(
              'Unverified or deactivated account',
              'EMAIL_NOT_VERIFIED',
              'Please verify your email address before signing in',
            ),
            ...errors('400', '429', '503'),
          },
        },
      },
      '/api/v1/auth/change-password': {
        post: {
          tags: ['auth'],
          summary: 'Change my password',
          description:
            'Requires the current password. Signs out other devices and starts a new session here: use the new `csrfToken` from the response.',
          security: authenticated,
          requestBody: { required: true, content: json('ChangePasswordBody') },
          responses: {
            '200': {
              description: 'Changed',
              content: dataOf({ type: 'object', properties: { csrfToken: { type: 'string' } } }),
            },
            '400': errorResponse(
              'Current password wrong or new password weak',
              'INVALID_CURRENT_PASSWORD',
              'The current password is incorrect',
            ),
            ...errors('401', '403'),
          },
        },
      },
      '/api/v1/auth/logout': {
        post: {
          tags: ['auth'],
          summary: 'Log out',
          security: authenticated,
          responses: { '204': { description: 'Session destroyed' }, ...errors('403') },
        },
      },
      '/api/v1/auth/sessions': {
        get: {
          tags: ['auth'],
          summary: 'List my sessions',
          security: sessionOnly,
          responses: {
            '200': {
              description: 'Sessions',
              content: dataOf({ type: 'array', items: ref('SessionDto') }),
            },
            ...errors('401'),
          },
        },
        delete: {
          tags: ['auth'],
          summary: 'Sign out all other devices',
          security: authenticated,
          responses: {
            '200': {
              description: 'Number of sessions revoked',
              content: dataOf({
                type: 'object',
                properties: { revoked: { type: 'integer', example: 2 } },
              }),
            },
            ...errors('401', '403'),
          },
        },
      },
      '/api/v1/auth/sessions/{handle}': {
        delete: {
          tags: ['auth'],
          summary: 'Revoke one of my sessions',
          security: authenticated,
          parameters: [
            {
              name: 'handle',
              in: 'path',
              required: true,
              schema: { type: 'string', example: 'Wg3NZ3rsEHhWp3qUWHuiTA' },
            },
          ],
          responses: { '204': { description: 'Revoked' }, ...errors('400', '401', '403', '404') },
        },
      },
      '/api/v1/auth/mfa/verify': {
        post: {
          tags: ['mfa', 'auth'],
          summary: 'Sign in, step 2: second factor',
          description:
            'After `POST /auth/login` returned `mfaRequired: true`. Send a 6-digit `code` from the authenticator app, or one `recoveryCode`. Each code works once. The pending sign-in expires after 5 minutes or 5 wrong codes.',
          requestBody: { required: true, content: json('MfaVerifyBody') },
          responses: {
            '200': {
              description: 'Signed in; new session cookie set',
              content: dataOf({
                type: 'object',
                properties: {
                  mfaRequired: { const: false },
                  user: ref('UserDto'),
                  csrfToken: { type: 'string' },
                },
              }),
            },
            '400': errorResponse(
              'Wrong or already used code',
              'INVALID_MFA_CODE',
              'The code is incorrect or has already been used',
            ),
            '401': errorResponse(
              'No pending sign-in, or it expired',
              'MFA_CHALLENGE_EXPIRED',
              'Your sign-in has expired. Please sign in again.',
            ),
            ...errors('429', '503'),
          },
        },
      },
      '/api/v1/auth/mfa/setup': {
        post: {
          tags: ['mfa'],
          summary: 'Start two-factor setup',
          description:
            'Administrators only. Requires the password. Returns the secret and an `otpauth://` URI to add to an authenticator app (shown once). Confirm with `POST /auth/mfa/enable` within 10 minutes.',
          security: authenticated,
          requestBody: { required: true, content: json('MfaSetupBody') },
          responses: {
            '200': {
              description: 'Secret for the authenticator app',
              content: dataOf({
                type: 'object',
                properties: {
                  secret: { type: 'string', example: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP' },
                  otpauthUri: {
                    type: 'string',
                    example:
                      'otpauth://totp/StreamHub:admin%40example.com?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=StreamHub&algorithm=SHA1&digits=6&period=30',
                  },
                },
              }),
            },
            '409': errorResponse(
              'Already enabled',
              'MFA_ALREADY_ENABLED',
              'Two-factor authentication is already on',
            ),
            ...errors('400', '401', '403', '429'),
          },
        },
      },
      '/api/v1/auth/mfa/enable': {
        post: {
          tags: ['mfa'],
          summary: 'Confirm setup with a first code',
          description:
            'Turns two-factor on and returns 10 single-use recovery codes (shown once). Signs out other devices and starts a new session here: use the new `csrfToken`.',
          security: authenticated,
          requestBody: { required: true, content: json('MfaEnableBody') },
          responses: {
            '200': {
              description: 'Enabled',
              content: dataOf({
                type: 'object',
                properties: {
                  recoveryCodes: {
                    type: 'array',
                    items: { type: 'string' },
                    example: ['k7m2p-x9qr4', 'a3bc5-d6efg'],
                  },
                  csrfToken: { type: 'string' },
                },
              }),
            },
            '400': errorResponse(
              'Wrong code or setup expired',
              'INVALID_MFA_CODE',
              'The code is incorrect or has already been used',
            ),
            ...errors('401', '403', '429'),
          },
        },
      },
      '/api/v1/auth/mfa/disable': {
        post: {
          tags: ['mfa'],
          summary: 'Turn two-factor off',
          description: 'Requires the password and a current code or a recovery code.',
          security: authenticated,
          requestBody: { required: true, content: json('MfaDisableBody') },
          responses: {
            '204': { description: 'Disabled' },
            '400': errorResponse(
              'Wrong password or code',
              'INVALID_MFA_CODE',
              'The code is incorrect or has already been used',
            ),
            ...errors('401', '403', '429'),
          },
        },
      },
      '/api/v1/auth/mfa/recovery-codes': {
        post: {
          tags: ['mfa'],
          summary: 'Replace my recovery codes',
          description:
            'Requires the password and a current code. The old recovery codes stop working.',
          security: authenticated,
          requestBody: { required: true, content: json('MfaRecoveryCodesBody') },
          responses: {
            '200': {
              description: 'New recovery codes (shown once)',
              content: dataOf({
                type: 'object',
                properties: { recoveryCodes: { type: 'array', items: { type: 'string' } } },
              }),
            },
            '400': errorResponse(
              'Wrong password or code',
              'INVALID_MFA_CODE',
              'The code is incorrect or has already been used',
            ),
            ...errors('401', '403', '429'),
          },
        },
      },
      '/api/v1/admin/users': {
        get: {
          tags: ['accounts'],
          summary: 'List accounts',
          description: 'Newest first; filter by role, status, or the start of the email or name.',
          security: sessionOnly,
          parameters: queryParams(adminUsersQuerySchema),
          responses: {
            '200': { description: 'Accounts', content: pageOf('AdminUserDto') },
            ...errors('400', '401', '403'),
          },
        },
        post: {
          tags: ['accounts'],
          summary: 'Invite someone',
          description:
            'Creates an INVITED account with the chosen role and emails a single-use link to choose a password.',
          security: authenticated,
          requestBody: { required: true, content: json('InviteUserBody') },
          responses: {
            '201': { description: 'Invited', content: dataOf(ref('AdminUserDto')) },
            '409': errorResponse(
              'Email taken',
              'EMAIL_TAKEN',
              'An account with this email already exists',
            ),
            ...errors('400', '401', '403'),
          },
        },
      },
      '/api/v1/admin/users/{id}': {
        patch: {
          tags: ['accounts'],
          summary: 'Change role or status',
          description:
            'Roles apply on the next request. Deactivating ends every session and withdraws pending invitations. You cannot change your own account.',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('UpdateUserBody') },
          responses: {
            '200': { description: 'Updated', content: dataOf(ref('AdminUserDto')) },
            '409': errorResponse(
              'Not allowed',
              'SELF_CHANGE',
              'You cannot change your own role or status',
            ),
            ...errors('400', '401', '403', '404'),
          },
        },
      },
      '/api/v1/admin/users/{id}/invitation': {
        post: {
          tags: ['accounts'],
          summary: 'Resend an invitation',
          description: 'A new link replaces the previous one.',
          security: authenticated,
          parameters: [idParam],
          responses: {
            '202': { description: 'Sent', content: message('A new invitation has been sent.') },
            '409': errorResponse(
              'Already active',
              'NOT_INVITED',
              'This account has already been activated',
            ),
            ...errors('400', '401', '403', '404'),
          },
        },
      },
      '/api/v1/catalogue': {
        get: {
          tags: ['sign-up'],
          summary: 'Public catalogue',
          description: 'Active courses and packs, for the sign-up page. No sign-in needed.',
          responses: {
            '200': { description: 'Catalogue', content: dataOf(ref('PublicCatalogueDto')) },
          },
        },
      },
      '/api/v1/registrations/options': {
        get: {
          tags: ['sign-up'],
          summary: 'Sign-up settings',
          description:
            'Whether sign-up is open, whether it needs approval, and the Turnstile site key (null when the bot check is off).',
          responses: {
            '200': { description: 'Options', content: dataOf(ref('RegistrationOptionsDto')) },
          },
        },
      },
      '/api/v1/teacher-applications': {
        post: {
          tags: ['sign-up'],
          summary: 'Apply to teach',
          description:
            'Public. The principal reviews it; approval creates a school account and emails an activation link to this address. A repeat application while one is pending is answered the same way and ignored.',
          requestBody: { required: true, content: json('TeacherApplicationBody') },
          responses: {
            '202': {
              description: 'Received',
              content: message('Thank you. If your application is approved, we will email you.'),
            },
            ...errors('400', '403', '429'),
          },
        },
      },
      '/api/v1/admin/registrations': {
        get: {
          tags: ['sign-up'],
          summary: 'Review queue',
          description:
            'kind=STUDENT for supervisors and admins; kind=TEACHER for admins. Pending requests oldest first.',
          security: sessionOnly,
          parameters: queryParams(registrationsQuerySchema),
          responses: {
            '200': { description: 'Requests', content: pageOf('RegistrationDto') },
            ...errors('400', '401', '403'),
          },
        },
      },
      '/api/v1/admin/registrations/{id}/approve': {
        post: {
          tags: ['sign-up'],
          summary: 'Approve',
          description:
            'Student: activates the account and enrols them (needs a confirmed email). Teacher: loginEmail is the school address; an invitation goes to the personal address they applied with.',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('ApproveRegistrationBody') },
          responses: {
            '200': { description: 'Approved', content: message('Approved.') },
            '409': errorResponse(
              'Already reviewed, email not confirmed, or address taken',
              'ALREADY_REVIEWED',
              'This request has already been reviewed',
            ),
            ...errors('400', '401', '403', '404'),
          },
        },
      },
      '/api/v1/admin/registrations/{id}/reject': {
        post: {
          tags: ['sign-up'],
          summary: 'Reject',
          description:
            'Student: the pending account is deleted. The person gets an email with the reason, if one is given.',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('RejectRegistrationBody') },
          responses: {
            '200': { description: 'Rejected', content: message('Rejected.') },
            '409': errorResponse(
              'Already reviewed',
              'ALREADY_REVIEWED',
              'This request has already been reviewed',
            ),
            ...errors('400', '401', '403', '404'),
          },
        },
      },
      '/api/v1/admin/packs': {
        get: {
          tags: ['sign-up'],
          summary: 'List packs',
          security: sessionOnly,
          responses: {
            '200': {
              description: 'Packs',
              content: dataOf({ type: 'array', items: ref('PackDto') }),
            },
            ...errors('401', '403'),
          },
        },
        post: {
          tags: ['sign-up'],
          summary: 'Create a pack',
          security: authenticated,
          requestBody: { required: true, content: json('CreatePackBody') },
          responses: {
            '201': { description: 'Created', content: dataOf(ref('PackDto')) },
            ...errors('400', '401', '403'),
          },
        },
      },
      '/api/v1/admin/packs/{id}': {
        patch: {
          tags: ['sign-up'],
          summary: 'Change a pack',
          description: 'Archive a pack to take it off the sign-up page.',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('UpdatePackBody') },
          responses: {
            '200': { description: 'Updated', content: dataOf(ref('PackDto')) },
            ...errors('400', '401', '403', '404'),
          },
        },
      },
      '/api/v1/courses/{courseId}/assignments': {
        get: {
          tags: ['coursework'],
          summary: 'Assignments of a course',
          description:
            'Teachers see drafts and hand-in counts; students see published work and their own submission.',
          security: sessionOnly,
          parameters: [{ ...idParam, name: 'courseId' }],
          responses: {
            '200': {
              description: 'Assignments',
              content: dataOf({ type: 'array', items: ref('AssignmentDto') }),
            },
            ...errors('401', '403', '404'),
          },
        },
        post: {
          tags: ['coursework'],
          summary: 'Set an assignment (as a draft)',
          security: authenticated,
          parameters: [{ ...idParam, name: 'courseId' }],
          requestBody: { required: true, content: json('CreateAssignmentBody') },
          responses: {
            '201': { description: 'Created', content: dataOf(ref('AssignmentDto')) },
            ...errors('400', '401', '403', '404'),
          },
        },
      },
      '/api/v1/assignments/{id}': {
        get: {
          tags: ['coursework'],
          summary: 'One assignment',
          security: sessionOnly,
          parameters: [idParam],
          responses: {
            '200': { description: 'Assignment', content: dataOf(ref('AssignmentDto')) },
            ...errors('401', '403', '404'),
          },
        },
        patch: {
          tags: ['coursework'],
          summary: 'Change, publish, close or attach files',
          description:
            'The first publish emails the enrolled students. A draft cannot come back once work was handed in.',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('UpdateAssignmentBody') },
          responses: {
            '200': { description: 'Updated', content: dataOf(ref('AssignmentDto')) },
            ...errors('400', '401', '403', '404'),
          },
        },
        delete: {
          tags: ['coursework'],
          summary: 'Delete a draft',
          security: authenticated,
          parameters: [idParam],
          responses: { '204': { description: 'Deleted' }, ...errors('401', '403', '404') },
        },
      },
      '/api/v1/assignments/{id}/files': {
        post: {
          tags: ['coursework'],
          summary: 'Start a file upload',
          description:
            'Teachers: an attachment. Students: their work (while open and not graded). PUT the file to uploadUrl with the given headers, then attach it by id.',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('StartFileUploadBody') },
          responses: {
            '201': { description: 'Upload URL', content: dataOf(ref('FileUploadDto')) },
            ...errors('400', '401', '403', '404', '429'),
          },
        },
      },
      '/api/v1/assignments/{id}/submission': {
        put: {
          tags: ['coursework'],
          summary: 'Hand in (or replace) my work',
          description:
            'Late work is accepted and marked late. Graded work is final (409 ALREADY_GRADED).',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('SubmitBody') },
          responses: {
            '200': { description: 'Submission', content: dataOf(ref('SubmissionDto')) },
            ...errors('400', '401', '403', '404'),
          },
        },
      },
      '/api/v1/assignments/{id}/submissions': {
        get: {
          tags: ['coursework'],
          summary: 'Hand-ins by student',
          description: 'One row per enrolled student: MISSING, SUBMITTED, LATE or GRADED.',
          security: sessionOnly,
          parameters: [idParam],
          responses: {
            '200': {
              description: 'Rows',
              content: dataOf({ type: 'array', items: ref('SubmissionRowDto') }),
            },
            ...errors('401', '403', '404'),
          },
        },
      },
      '/api/v1/submissions/{id}/grade': {
        put: {
          tags: ['coursework'],
          summary: 'Grade (released at once)',
          description:
            'The student is emailed that a grade is ready; the mark itself is only in the app.',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('GradeBody') },
          responses: {
            '200': { description: 'Graded', content: dataOf(ref('SubmissionDto')) },
            ...errors('400', '401', '403', '404'),
          },
        },
      },
      '/api/v1/coursework-files/{id}/download': {
        get: {
          tags: ['coursework'],
          summary: 'Download link',
          description:
            'A 5-minute link that always downloads (never renders). Students get their own files and the attachments of their courses.',
          security: sessionOnly,
          parameters: [idParam],
          responses: {
            '200': { description: 'Link', content: dataOf(ref('DownloadDto')) },
            ...errors('401', '403', '404'),
          },
        },
      },
      '/api/v1/courses': {
        get: {
          tags: ['courses'],
          summary: 'My courses',
          description:
            'Students: courses they are enrolled in. Teachers: courses they teach (and any they are enrolled in). Administrators: every course. Archived courses are visible to administrators only.',
          security: sessionOnly,
          parameters: queryParams(coursesQuerySchema),
          responses: {
            '200': { description: 'Courses', content: pageOf('CourseDto') },
            ...errors('400', '401', '403'),
          },
        },
        post: {
          tags: ['courses'],
          summary: 'Create a course',
          security: authenticated,
          requestBody: { required: true, content: json('CreateCourseBody') },
          responses: {
            '201': { description: 'Created', content: dataOf(ref('CourseDto')) },
            ...errors('400', '401', '403'),
          },
        },
      },
      '/api/v1/courses/{id}': {
        get: {
          tags: ['courses'],
          summary: 'A course with its lessons',
          description:
            'Lessons in order. Students see published, processed lessons; teachers and administrators see every lesson with its statuses. 404 for courses outside the user’s own.',
          security: sessionOnly,
          parameters: [idParam],
          responses: {
            '200': { description: 'Course', content: dataOf(ref('CourseDetailDto')) },
            ...errors('400', '401', '403', '404'),
          },
        },
        patch: {
          tags: ['courses'],
          summary: 'Edit or archive a course',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('UpdateCourseBody') },
          responses: {
            '200': { description: 'Updated', content: dataOf(ref('CourseDto')) },
            ...errors('400', '401', '403', '404'),
          },
        },
      },
      '/api/v1/courses/{id}/teachers': {
        put: {
          tags: ['courses'],
          summary: 'Set the course’s teachers',
          description:
            'Replaces the list. Teachers must be active or invited TEACHER or ADMIN accounts.',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('SetCourseTeachersBody') },
          responses: {
            '200': { description: 'Updated', content: dataOf(ref('CourseDto')) },
            ...errors('400', '401', '403', '404'),
          },
        },
      },
      '/api/v1/courses/{id}/enrolments': {
        get: {
          tags: ['courses'],
          summary: 'Students enrolled in the course',
          description: 'For administrators and the course’s teachers.',
          security: sessionOnly,
          parameters: [idParam, ...queryParams(paginationQuerySchema)],
          responses: {
            '200': { description: 'Enrolments', content: pageOf('EnrolmentDto') },
            ...errors('400', '401', '403', '404'),
          },
        },
        post: {
          tags: ['courses'],
          summary: 'Enrol students',
          description:
            'Idempotent: students already enrolled are skipped. Only active or invited STUDENT accounts.',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('EnrolStudentsBody') },
          responses: {
            '200': {
              description: 'Enrolled',
              content: dataOf({
                type: 'object',
                properties: { added: { type: 'integer', example: 3 } },
              }),
            },
            ...errors('400', '401', '403', '404'),
          },
        },
      },
      '/api/v1/courses/{id}/enrolments/{userId}': {
        delete: {
          tags: ['courses'],
          summary: 'Remove a student from the course',
          description:
            'Access ends at once; the student’s history and favourites keep the entries but hide them.',
          security: authenticated,
          parameters: [idParam, { ...idParam, name: 'userId' }],
          responses: { '204': { description: 'Removed' }, ...errors('400', '401', '403', '404') },
        },
      },
      '/api/v1/courses/{id}/lessons': {
        post: {
          tags: ['courses'],
          summary: 'Add a lesson',
          description:
            'For the course’s teachers and administrators. Creates a draft video at the end of the course; upload its file with /admin/videos/{id}/upload, then publish it with /videos/{id}/publish.',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('CreateLessonBody') },
          responses: {
            '201': { description: 'Created', content: dataOf(ref('AdminVideoDto')) },
            ...errors('400', '401', '403', '404'),
          },
        },
      },
      '/api/v1/courses/{id}/lessons/order': {
        put: {
          tags: ['courses'],
          summary: 'Reorder lessons',
          description: 'The body lists every lesson of the course exactly once, in the new order.',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('ReorderLessonsBody') },
          responses: {
            '200': { description: 'Reordered', content: dataOf(ref('CourseDetailDto')) },
            ...errors('400', '401', '403', '404'),
          },
        },
      },
      '/api/v1/categories': {
        get: {
          tags: ['categories'],
          summary: 'List categories',
          description: 'Sorted by name; at most 200.',
          security: sessionOnly,
          responses: {
            '200': {
              description: 'Categories',
              content: dataOf({ type: 'array', items: ref('CategoryDto') }),
            },
            ...errors('401', '403'),
          },
        },
        post: {
          tags: ['categories'],
          summary: 'Create a category',
          security: authenticated,
          requestBody: { required: true, content: json('CreateCategoryBody') },
          responses: {
            '201': { description: 'Created', content: dataOf(ref('CategoryDto')) },
            '409': errorResponse(
              'Name taken',
              'CATEGORY_EXISTS',
              'A category with this name already exists',
            ),
            ...errors('400', '401', '403'),
          },
        },
      },
      '/api/v1/categories/{id}': {
        patch: {
          tags: ['categories'],
          summary: 'Rename or describe a category',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('UpdateCategoryBody') },
          responses: {
            '200': { description: 'Updated', content: dataOf(ref('CategoryDto')) },
            '409': errorResponse(
              'Name taken',
              'CATEGORY_EXISTS',
              'A category with this name already exists',
            ),
            ...errors('400', '401', '403', '404'),
          },
        },
        delete: {
          tags: ['categories'],
          summary: 'Delete a category',
          description: 'Refused while any video uses it.',
          security: authenticated,
          parameters: [idParam],
          responses: {
            '204': { description: 'Deleted' },
            '409': errorResponse(
              'Still in use',
              'CATEGORY_IN_USE',
              'The category is used by 3 video(s); move them to another category first',
            ),
            ...errors('400', '401', '403', '404'),
          },
        },
      },
      '/api/v1/videos': {
        get: {
          tags: ['videos'],
          summary: 'Browse the catalogue',
          description:
            'Published, processed, public videos, newest first. `q` searches titles and descriptions.',
          security: sessionOnly,
          parameters: queryParams(catalogueQuerySchema),
          responses: {
            '200': { description: 'A page of videos', content: pageOf('CatalogueVideoDto') },
            ...errors('400', '401', '403'),
          },
        },
        post: {
          tags: ['videos'],
          summary: 'Create a video (draft)',
          description:
            'Creates the metadata record. The file is uploaded afterwards (uploads, Phase 4b); until then processing is INITIATED.',
          security: authenticated,
          requestBody: { required: true, content: json('CreateVideoBody') },
          responses: {
            '201': { description: 'Created', content: dataOf(ref('AdminVideoDto')) },
            ...errors('400', '401', '403'),
          },
        },
      },
      '/api/v1/videos/{id}': {
        get: {
          tags: ['videos'],
          summary: 'One video',
          description:
            'Viewers get published, processed videos (public or unlisted) and 404 for anything else. Administrators get any non-deleted video with management fields.',
          security: sessionOnly,
          parameters: [idParam],
          responses: {
            '200': {
              description: 'Video (AdminVideoDto for administrators)',
              content: dataOf(ref('CatalogueVideoDto')),
            },
            ...errors('400', '401', '404'),
          },
        },
        patch: {
          tags: ['videos'],
          summary: 'Edit video details',
          description:
            'Title, description, category and visibility only; statuses change through the action endpoints.',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('UpdateVideoBody') },
          responses: {
            '200': { description: 'Updated', content: dataOf(ref('AdminVideoDto')) },
            ...errors('400', '401', '403', '404'),
          },
        },
        delete: {
          tags: ['videos'],
          summary: 'Delete a video',
          description:
            'Soft delete: hidden everywhere immediately; files are removed by a cleanup job.',
          security: authenticated,
          parameters: [idParam],
          responses: { '204': { description: 'Deleted' }, ...errors('400', '401', '403', '404') },
        },
      },
      '/api/v1/videos/{id}/publish': videoTransition(
        'Publish',
        'From DRAFT, and only when processing is READY.',
      ),
      '/api/v1/videos/{id}/unpublish': videoTransition(
        'Unpublish',
        'From PUBLISHED back to DRAFT.',
      ),
      '/api/v1/videos/{id}/archive': videoTransition('Archive', 'From DRAFT or PUBLISHED.'),
      '/api/v1/videos/{id}/restore': videoTransition('Restore', 'From ARCHIVED back to DRAFT.'),
      '/api/v1/admin/videos': {
        get: {
          tags: ['admin', 'videos'],
          summary: 'All videos, any state',
          security: sessionOnly,
          parameters: queryParams(adminVideosQuerySchema),
          responses: {
            '200': { description: 'A page of videos', content: pageOf('AdminVideoDto') },
            ...errors('400', '401', '403'),
          },
        },
      },
      '/api/v1/videos/{id}/playback': {
        get: {
          tags: ['library'],
          summary: 'Get a signed media URL',
          description:
            'Published, processed videos for everyone signed in; administrators can also preview a verified upload (preview: true). The URL supports range requests (206) and expires at expiresAt: ask again then, or when the player gets a 403. Includes the resume position. 60 per minute per user.',
          security: sessionOnly,
          parameters: [idParam],
          responses: {
            '200': { description: 'Playback details', content: dataOf(ref('PlaybackDto')) },
            ...errors('401', '403', '404', '429'),
          },
        },
      },
      '/api/v1/videos/{id}/hls/master.m3u8': {
        get: {
          tags: ['library'],
          summary: 'HLS master playlist',
          description:
            'For processed videos (playback kind hls). Lists one media playlist per rendition. Send the session cookie; the response is private and never cached. 120 playlist requests per minute per user.',
          security: sessionOnly,
          parameters: [idParam],
          responses: {
            '200': {
              description: 'Master playlist',
              content: { 'application/vnd.apple.mpegurl': { schema: { type: 'string' } } },
            },
            ...errors('401', '403', '404', '429'),
          },
        },
      },
      '/api/v1/videos/{id}/hls/{rendition}/index.m3u8': {
        get: {
          tags: ['library'],
          summary: 'HLS media playlist for one rendition',
          description:
            'Segment entries are signed storage URLs (valid for the playback URL lifetime), so the player downloads segments straight from storage.',
          security: sessionOnly,
          parameters: [
            idParam,
            {
              name: 'rendition',
              in: 'path',
              required: true,
              schema: { type: 'string', pattern: '^\\d{3,4}p$', example: '720p' },
            },
          ],
          responses: {
            '200': {
              description: 'Media playlist',
              content: { 'application/vnd.apple.mpegurl': { schema: { type: 'string' } } },
            },
            ...errors('400', '401', '403', '404', '429'),
          },
        },
      },
      '/api/v1/videos/{id}/progress': {
        put: {
          tags: ['library'],
          summary: 'Save the playback position',
          description:
            'The player reports every 30 to 60 seconds. At 95% of the duration the video counts as finished and starts from the beginning next time. 30 per minute per user.',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('ProgressBody') },
          responses: {
            '204': { description: 'Saved' },
            ...errors('400', '401', '403', '404', '429'),
          },
        },
      },
      '/api/v1/videos/{id}/favourite': {
        put: {
          tags: ['library'],
          summary: 'Add to favourites',
          description: 'Idempotent. Only videos the user can watch.',
          security: authenticated,
          parameters: [idParam],
          responses: { '204': { description: 'Saved' }, ...errors('401', '403', '404') },
        },
        delete: {
          tags: ['library'],
          summary: 'Remove from favourites',
          description: 'Idempotent.',
          security: authenticated,
          parameters: [idParam],
          responses: { '204': { description: 'Removed' }, ...errors('401', '403') },
        },
      },
      '/api/v1/users/me/history': {
        get: {
          tags: ['library'],
          summary: 'My watch history',
          description:
            'Newest first. Videos that are no longer watchable (unpublished, archived, deleted) are left out.',
          security: sessionOnly,
          parameters: queryParams(paginationQuerySchema),
          responses: {
            '200': {
              description: 'A page of history entries',
              content: pageOf('HistoryEntryDto'),
            },
            ...errors('400', '401', '403'),
          },
        },
      },
      '/api/v1/users/me/history/{id}': {
        delete: {
          tags: ['library'],
          summary: 'Remove a video from my history',
          description: 'Idempotent. `id` is the video id.',
          security: authenticated,
          parameters: [idParam],
          responses: { '204': { description: 'Removed' }, ...errors('401', '403') },
        },
      },
      '/api/v1/users/me/favourites': {
        get: {
          tags: ['library'],
          summary: 'My favourites',
          description: 'Newest first; videos that are no longer watchable are left out.',
          security: sessionOnly,
          parameters: queryParams(paginationQuerySchema),
          responses: {
            '200': { description: 'A page of favourites', content: pageOf('FavouriteDto') },
            ...errors('400', '401', '403'),
          },
        },
      },
      '/api/v1/admin/videos/{id}/upload': {
        post: {
          tags: ['uploads'],
          summary: 'Start the upload',
          description:
            'For a video in INITIATED. Returns a pre-signed PUT URL per part; every part except the last must be exactly partSizeBytes. The video moves to UPLOADING. One upload per video.',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('StartUploadBody') },
          responses: {
            '201': { description: 'Upload started', content: dataOf(ref('UploadSessionDto')) },
            '409': INVALID_TRANSITION,
            '413': errorResponse(
              'File larger than allowed',
              'UPLOAD_TOO_LARGE',
              'The file is larger than allowed',
              { maxBytes: 2147483648 },
            ),
            ...errors('400', '401', '403', '404'),
          },
        },
        get: {
          tags: ['uploads'],
          summary: 'Upload status',
          security: sessionOnly,
          parameters: [idParam],
          responses: {
            '200': { description: 'The upload', content: dataOf(ref('UploadDto')) },
            ...errors('401', '403', '404'),
          },
        },
      },
      '/api/v1/admin/videos/{id}/upload/part-urls': {
        post: {
          tags: ['uploads'],
          summary: 'Fresh URLs for some parts',
          description: 'When part URLs expired before the parts were sent. At most 100 per call.',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('UploadPartUrlsBody') },
          responses: {
            '200': { description: 'Signed URLs', content: dataOf(ref('PartUrlsDto')) },
            '409': UPLOAD_NOT_ACTIVE,
            '410': UPLOAD_EXPIRED,
            ...errors('400', '401', '403', '404'),
          },
        },
      },
      '/api/v1/admin/videos/{id}/upload/complete': {
        post: {
          tags: ['uploads'],
          summary: 'Complete and verify the upload',
          description:
            'Send every part with its ETag. The API completes the multipart upload, then checks the stored size and the file signature. On success the video moves to VERIFYING; a wrong file is deleted and the video moves to FAILED.',
          security: authenticated,
          parameters: [idParam],
          requestBody: { required: true, content: json('CompleteUploadBody') },
          responses: {
            '200': { description: 'Upload completed', content: dataOf(ref('UploadDto')) },
            '409': UPLOAD_NOT_ACTIVE,
            '410': UPLOAD_EXPIRED,
            '422': errorResponse(
              'The file failed verification',
              'UPLOAD_VERIFICATION_FAILED',
              'The uploaded file was rejected',
              { reason: 'file content is not video/mp4' },
            ),
            ...errors('400', '401', '403', '404'),
          },
        },
      },
      '/api/v1/admin/videos/{id}/upload/abort': {
        post: {
          tags: ['uploads'],
          summary: 'Cancel the upload',
          description: 'Storage discards the parts; the video moves to ABORTED.',
          security: authenticated,
          parameters: [idParam],
          responses: {
            '200': { description: 'Upload cancelled', content: dataOf(ref('UploadDto')) },
            '409': UPLOAD_NOT_ACTIVE,
            ...errors('401', '403', '404'),
          },
        },
      },
      '/api/v1/admin/audit-logs': {
        get: {
          tags: ['admin'],
          summary: 'Audit log',
          description: 'Every privileged change, newest first.',
          security: sessionOnly,
          parameters: queryParams(auditLogsQuerySchema),
          responses: {
            '200': { description: 'A page of audit records', content: pageOf('AuditLogDto') },
            ...errors('400', '401', '403'),
          },
        },
      },
      '/api/v1/users/me': {
        get: {
          tags: ['users'],
          summary: 'My profile',
          security: sessionOnly,
          responses: {
            '200': { description: 'Profile', content: dataOf(ref('UserDto')) },
            ...errors('401'),
          },
        },
        patch: {
          tags: ['users'],
          summary: 'Update my profile',
          security: authenticated,
          requestBody: { required: true, content: json('UpdateProfileBody') },
          responses: {
            '200': { description: 'Updated profile', content: dataOf(ref('UserDto')) },
            ...errors('400', '401', '403'),
          },
        },
      },
      '/api/v1/users/me/deactivate': {
        post: {
          tags: ['users'],
          summary: 'Deactivate my account',
          description:
            'Requires the password. Signs out every session; the account can no longer log in.',
          security: authenticated,
          requestBody: { required: true, content: json('DeactivateAccountBody') },
          responses: {
            '204': { description: 'Deactivated' },
            '400': errorResponse(
              'Wrong password',
              'INVALID_CURRENT_PASSWORD',
              'The password is incorrect',
            ),
            ...errors('401', '403'),
          },
        },
      },
    },
    components: {
      schemas: {
        ErrorBody: schema(ErrorBody),
        ReadinessReport: schema(ReadinessReport),
        ApiInfo: schema(ApiInfo),
        RegisterBody: body(registerBodySchema),
        LoginBody: body(loginBodySchema),
        VerifyEmailBody: body(verifyEmailBodySchema),
        EmailOnlyBody: body(emailOnlyBodySchema),
        ResetPasswordBody: body(resetPasswordBodySchema),
        ChangePasswordBody: body(changePasswordBodySchema),
        DeactivateAccountBody: body(deactivateAccountBodySchema),
        UpdateProfileBody: body(updateProfileBodySchema),
        CreateCategoryBody: body(createCategoryBodySchema),
        UpdateCategoryBody: body(updateCategoryBodySchema),
        CreateVideoBody: body(createVideoBodySchema),
        UpdateVideoBody: body(updateVideoBodySchema),
        PageMeta: schema(pageMetaSchema),
        CategoryDto: schema(categoryDtoSchema),
        CatalogueVideoDto: schema(catalogueVideoDtoSchema),
        AdminVideoDto: schema(adminVideoDtoSchema),
        AuditLogDto: schema(auditLogDtoSchema),
        StartUploadBody: body(startUploadBodySchema),
        UploadPartUrlsBody: body(uploadPartUrlsBodySchema),
        CompleteUploadBody: body(completeUploadBodySchema),
        UploadDto: schema(uploadDtoSchema),
        UploadSessionDto: schema(uploadSessionDtoSchema),
        PartUrlsDto: schema(partUrlsDtoSchema),
        ProgressBody: body(progressBodySchema),
        PlaybackDto: schema(playbackDtoSchema),
        HistoryEntryDto: schema(historyEntryDtoSchema),
        FavouriteDto: schema(favouriteDtoSchema),
        MfaSetupBody: body(mfaSetupBodySchema),
        MfaEnableBody: body(mfaEnableBodySchema),
        MfaVerifyBody: body(mfaVerifyBodySchema),
        MfaDisableBody: body(mfaDisableBodySchema),
        MfaRecoveryCodesBody: body(mfaRecoveryCodesBodySchema),
        UserDto: schema(userDtoSchema),
        AcceptInvitationBody: body(acceptInvitationBodySchema),
        InviteUserBody: body(inviteUserBodySchema),
        UpdateUserBody: body(updateUserBodySchema),
        AdminUserDto: schema(adminUserDtoSchema),
        CreateCourseBody: body(createCourseBodySchema),
        UpdateCourseBody: body(updateCourseBodySchema),
        SetCourseTeachersBody: body(setCourseTeachersBodySchema),
        EnrolStudentsBody: body(enrolStudentsBodySchema),
        CreateLessonBody: body(createLessonBodySchema),
        ReorderLessonsBody: body(reorderLessonsBodySchema),
        CourseDto: schema(courseDtoSchema),
        LessonDto: schema(lessonDtoSchema),
        CourseDetailDto: schema(courseDetailDtoSchema),
        EnrolmentDto: schema(enrolmentDtoSchema),
        SessionDto: schema(sessionDtoSchema),
        TeacherApplicationBody: body(teacherApplicationBodySchema),
        ApproveRegistrationBody: body(approveRegistrationBodySchema),
        RejectRegistrationBody: body(rejectRegistrationBodySchema),
        RegistrationDto: schema(registrationDtoSchema),
        CreatePackBody: body(createPackBodySchema),
        UpdatePackBody: body(updatePackBodySchema),
        PackDto: schema(packDtoSchema),
        PublicCatalogueDto: schema(publicCatalogueDtoSchema),
        RegistrationOptionsDto: schema(registrationOptionsDtoSchema),
        CreateAssignmentBody: body(createAssignmentBodySchema),
        UpdateAssignmentBody: body(updateAssignmentBodySchema),
        StartFileUploadBody: body(startFileUploadBodySchema),
        SubmitBody: body(submitBodySchema),
        GradeBody: body(gradeBodySchema),
        AssignmentDto: schema(assignmentDtoSchema),
        SubmissionDto: schema(submissionDtoSchema),
        SubmissionRowDto: schema(submissionRowDtoSchema),
        FileUploadDto: schema(fileUploadDtoSchema),
        DownloadDto: schema(downloadDtoSchema),
      },
      responses: {
        E400: errorResponse('Validation failed', 'BAD_REQUEST', 'Request validation failed', [
          { location: 'body', path: 'password', message: 'must be at least 12 characters' },
        ]),
        E401: errorResponse(
          'Not signed in, or the session expired',
          'UNAUTHENTICATED',
          'Authentication required',
        ),
        E403: errorResponse(
          'Forbidden or CSRF check failed',
          'CSRF_FAILED',
          'Missing or invalid CSRF token',
        ),
        E404: errorResponse('Not found', 'NOT_FOUND', 'Session not found'),
        E429: errorResponse(
          'Too many requests (see Retry-After)',
          'TOO_MANY_REQUESTS',
          'Too many requests, please try again later',
        ),
        E500: errorResponse(
          'Unexpected server error',
          'INTERNAL_ERROR',
          'An unexpected error occurred',
        ),
        E503: errorResponse(
          'A dependency is unavailable',
          'SERVICE_UNAVAILABLE',
          'Service temporarily unavailable, please retry shortly',
        ),
      },
      securitySchemes: {
        sessionCookie: { type: 'apiKey', in: 'cookie', name: 'streamhub.sid' },
        csrfToken: { type: 'apiKey', in: 'header', name: 'X-CSRF-Token' },
      },
    },
  };
}
