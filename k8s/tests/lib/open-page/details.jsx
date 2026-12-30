import { CreationMethodBadge } from '@gitroom/frontend/components/launches/creation.method.badge';
import styles from './details.module.css';

export default function Details({ draft }) {
  return (
    <section className={styles.card}>
      Details __BUILD__{' '}
      <CreationMethodBadge creationMethod={draft.creationMethod} />{' '}
      {draft.content}
    </section>
  );
}
