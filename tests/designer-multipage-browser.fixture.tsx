import React from 'react';
import { createRoot } from 'react-dom/client';
import { createStore } from 'polotno/model/store';
import Workspace from 'polotno/canvas/workspace';
import { saveDesign } from '@gitroom/frontend/components/launches/polonto/save.design';

const store = createStore({ key: '', showCredit: true });
for (const [id, width] of [
  ['exported', 80],
  ['unexported', 120],
] as const) {
  const page = store.addPage({ width, height: 60 });
  page.addElement({
    type: 'figure',
    subType: 'rect',
    width,
    height: 60,
    fill: '#123456',
    custom: { creditId: id },
  });
}
async function save() {
  const output = document.querySelector('output')!;
  try {
    await saveDesign(store, async (blob, _name, _purpose, metadata) => {
      const bitmap = await createImageBitmap(blob);
      output.textContent = JSON.stringify({
        width: bitmap.width,
        height: bitmap.height,
        creditIds: metadata?.creditIds,
      });
      bitmap.close();
      return { id: 'local-export', path: '/local-export.png' };
    });
  } catch (error) {
    output.textContent = String(error);
  }
}
createRoot(document.body.appendChild(document.createElement('main'))).render(
  <>
    <div style={{ width: 500, height: 400 }}>
      <Workspace store={store} />
    </div>
    <button onClick={save}>Export design</button>
    <output />
  </>
);
