'use strict';
// Extra local Collabs fixtures. Running this script adds missing posts only.
const albums = [
  ['mixed', '18012345678909001', 'Mixed carousel · From the bay to the mountains', ['coast.png', 'dusk-balloon.mp4', 'ridge.png', 'sail-bay.mp4'], ['mira.studio', 'juno.films']],
  ['photos', '18012345678909002', 'Photo carousel · Four stops along the coast', ['dusk-balloon.png', 'coast.png', 'sail-bay.png', 'light.png'], ['kai.outside']],
  ['videos', '18012345678909003', 'Video carousel · Sail, float and watch the sunrise', ['sail-bay.mp4', 'dusk-balloon.mp4', 'light.mp4'], ['juno.films', 'north.archive']],
];
const ids = {'mira.studio':'351','juno.films':'352','kai.outside':'353','north.archive':'354'};
module.exports.sent = Object.fromEntries(
  albums.map(([,releaseId,,,users]) => [releaseId, users.map((username,i) => ({
    id:ids[username],username,invite_status: i ? 'Pending' : 'Accepted',
  }))])
);
if (require.main === module) {
  const {spawnSync}=require('node:child_process');
  const {statSync}=require('node:fs');
  const {join}=require('node:path');
  const asset=(file)=>{
    if (!statSync(join(__dirname,'../../tmp/ui-mock-uploads/ui-preview',file)).size) throw Error(file);
    return 'http://localhost:4200/uploads/ui-preview/'+file;
  };
  const records=albums.map(([name,release,caption,files,users],index)=>({
    id:'mock-carousel-'+name, release, caption:'<p>'+caption+'</p>', age:5*(index+1),
    images:files.map(file=>({path:asset(file),...(file.endsWith('.mp4') && {thumbnail:asset(file.replace('.mp4','.png'))})})),
    settings:{post_type:'post',collaborators:users.map(user=>({label:'@'+user}))},
  }));
  const input=`
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'postiz_ui_mock' OR NOT EXISTS (
    SELECT 1 FROM "Integration"
    WHERE "organizationId"='11111111-1111-4111-8111-111111111111'
      AND id='mockintinstagram1' AND "providerIdentifier"='instagram'
      AND "internalId"='178955000000001' AND "deletedAt" IS NULL
  ) THEN RAISE EXCEPTION 'Expected the mock Instagram account'; END IF;
END $$;
WITH fixtures AS (
  SELECT *, (now() AT TIME ZONE 'UTC') - age * interval '1 minute' AS published
  FROM jsonb_to_recordset($data$${JSON.stringify(records)}$data$::jsonb)
    AS f(id text, release text, caption text, age int, images jsonb, settings jsonb)
)
INSERT INTO "Post" (id, "group", "organizationId", "integrationId", content, state,
  "publishDate","publishedAt","updatedAt","releaseId",image,settings)
SELECT f.id, f.id, '11111111-1111-4111-8111-111111111111', 'mockintinstagram1',
  f.caption,'PUBLISHED',f.published,f.published,now() AT TIME ZONE 'UTC',f.release,f.images::text,f.settings::text
FROM fixtures f WHERE NOT EXISTS (
  SELECT 1 FROM "Post" p WHERE p."integrationId"='mockintinstagram1' AND p."releaseId"=f.release
) ON CONFLICT (id) DO NOTHING
RETURNING id,jsonb_array_length(image::jsonb) as items;
COMMIT;`;
  const result=spawnSync('docker',['exec','-i','postiz-postgres','psql','-X','-v','ON_ERROR_STOP=1','-U','postiz-local','-d','postiz_ui_mock'],{input,stdio:['pipe','inherit','inherit']});
  if(result.error) throw result.error;
  process.exitCode=result.status ?? 1;
}
