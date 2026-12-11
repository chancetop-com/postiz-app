2026-12-10T13:01:51Z bash -ec docker\ --context\ desktop-linux\ exec\ postiz-v2262-check19-pg\ psql\ -U\ postiz\ -d\ postgres\ -Atc\ \"show\ server_version\"\;\ docker\ --context\ desktop-linux\ exec\ postiz-v2262-check19-r2-redis\ redis-server\ --version\;\ \"\$TEMPORAL_CLI\"\ operator\ namespace\ describe\ --address\ \"\$TEMPORAL_ADDRESS\"\ --namespace\ default\;\ \"\$BROWSER_TRACER_PYTHON\"\ -B\ -c\ \"import\ dotenv\,\ psycopg\,\ httpx\,\ fastapi\;\ import\ sys\;\ print\(sys.version\)\"\;\ df\ -h\ . 
exit=0
finished=2026-12-10T13:01:52Z
