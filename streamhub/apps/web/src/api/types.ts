// Response and request shapes come from the same contracts the API validates
// with, so a changed field breaks the web build instead of the page.
export type * from '@streamhub/contracts';
export type { Role } from '@streamhub/shared';
