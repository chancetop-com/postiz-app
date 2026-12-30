import { formatPreviewText } from '@gitroom/frontend/components/launches/helpers/format-preview-text';
import styles from './preview.module.css';

export default function Preview({ draft }) {
  const html = formatPreviewText(draft.content, 0, draft.content.length);
  return (
    <section className={styles.card}>
      Preview __BUILD__ <span dangerouslySetInnerHTML={{ __html: html }} />
    </section>
  );
}
