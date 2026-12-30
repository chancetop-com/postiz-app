export function merchantLoginResponse() {
  return Response.json(
    { login: true },
    { headers: { auth: 'jwt-a', showorg: 'org-a' } }
  );
}
