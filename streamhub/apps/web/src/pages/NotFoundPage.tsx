import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <section>
      <h1>Not found</h1>
      <p>This page does not exist, or it is not part of your courses.</p>
      <p>
        <Link to="/">Back to my courses</Link>
      </p>
    </section>
  );
}
