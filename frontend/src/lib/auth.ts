import { request } from './api';

export const pendingRemix = 'pending-remix';

export async function authenticate(action: 'signin' | 'signout', callbackUrl = location.href) {
  const { csrfToken } = await request<{ csrfToken: string }>('/api/auth/csrf');
  const form = document.createElement('form');
  form.method = 'post';
  form.action = '/api/auth/' + (action === 'signin' ? 'signin/github' : 'signout');
  for (const [name, value] of Object.entries({ csrfToken, callbackUrl })) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.append(input);
  }
  document.body.append(form);
  form.submit();
  form.remove();
}
