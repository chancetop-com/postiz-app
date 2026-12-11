import React from 'react';
import { createRoot } from 'react-dom/client';
import {
  FetchWrapperComponent,
  useFetch,
} from '@gitroom/helpers/utils/custom.fetch';
import { VariableContextComponent } from '@gitroom/react/helpers/variable.context';
import { saveDesign } from '@gitroom/frontend/components/launches/polonto/save.design';
import { useMediaUpload } from '@gitroom/react/helpers/use.media.upload';

// Exercise the same generation and export boundaries as the designer. The local
// canvas stands in for the licensed Polotno editor.
function CanvasFixture() {
  const api = useFetch();
  const upload = useMediaUpload();
  const [result, setResult] = React.useState('');
  async function save(generated: boolean) {
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 1;
    const ctx = canvas.getContext('2d')!;
    const creditIds: string[] = [];
    if (generated) {
      const response = await api('/media/generate-image', {
        method: 'POST',
        body: JSON.stringify({ prompt: 'Blue tile' }),
      });
      const { output, creditId } = await response.json();
      const img = new Image();
      img.src = output;
      await img.decode();
      ctx.drawImage(img, 0, 0);
      creditIds.push(creditId);
    }
    const png = await new Promise<Blob>((resolve) =>
      canvas.toBlob((blob) => resolve(blob!))
    );
    const elements = creditIds.map((creditId) => ({ custom: { creditId } }));
    const saved = await saveDesign(
      {
        toBlob: async () => png,
        toJSON: () => ({
          pages: [{ children: [{ children: [...elements, ...elements] }] }],
        }),
      },
      upload
    );
    setResult(
      JSON.stringify({
        saved,
        creditIds,
        pixel: [...ctx.getImageData(0, 0, 1, 1).data],
      })
    );
  }
  return (
    <>
      <button onClick={() => save(true)}>Save generated canvas</button>
      <button onClick={() => save(false)}>Save ordinary canvas</button>
      <output>{result}</output>
    </>
  );
}

createRoot(document.body.appendChild(document.createElement('main'))).render(
  <VariableContextComponent {...({} as any)} storageProvider="azure">
    <FetchWrapperComponent baseUrl={location.origin}>
      <CanvasFixture />
    </FetchWrapperComponent>
  </VariableContextComponent>
);
