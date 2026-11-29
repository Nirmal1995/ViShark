import { auth } from '../api/endpoints.ts';
import { TokenPasswordForm } from './PasswordPages.tsx';

export function AcceptInvitationPage() {
  return (
    <TokenPasswordForm
      title="Welcome to StreamHub"
      intro="Choose a password to activate your account. You will sign in with your email and this password."
      submitLabel="Activate my account"
      submit={auth.acceptInvitation}
    />
  );
}
