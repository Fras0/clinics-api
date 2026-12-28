import { classifyRequest } from '../../src/common/rate-limit/rate-limit.classify';

describe('classifyRequest (unit)', () => {
  it('skips the health probe', () => {
    expect(classifyRequest('GET', '/health')).toBe('skip');
    expect(classifyRequest('GET', '/health/live')).toBe('skip');
    expect(classifyRequest('GET', '/health/ready')).toBe('skip');
  });

  it('classifies catalog UI, documents, and assets as catalog', () => {
    expect(classifyRequest('GET', '/api/docs')).toBe('catalog');
    expect(classifyRequest('GET', '/api/docs-json')).toBe('catalog');
    expect(classifyRequest('GET', '/api/docs-yaml')).toBe('catalog');
    expect(classifyRequest('GET', '/api/docs/swagger-ui.css')).toBe('catalog');
  });

  it('classifies register, login, renew, and reset-password as credential attempts', () => {
    expect(classifyRequest('POST', '/api/v1/auth/register')).toBe('credential');
    expect(classifyRequest('POST', '/api/v1/auth/login')).toBe('credential');
    expect(classifyRequest('POST', '/api/v1/auth/renew')).toBe('credential');
    expect(classifyRequest('POST', '/api/v1/auth/reset-password')).toBe('credential');
  });

  it('classifies sign-out, current session, and clinic routes as clinic operations', () => {
    expect(classifyRequest('POST', '/api/v1/auth/signout')).toBe('clinic');
    expect(classifyRequest('GET', '/api/v1/auth/me')).toBe('clinic');
    expect(classifyRequest('GET', '/api/v1/clinics')).toBe('clinic');
  });

  it('ignores query strings', () => {
    expect(classifyRequest('GET', '/health?ready=1')).toBe('skip');
    expect(classifyRequest('GET', '/api/docs?foo=1')).toBe('catalog');
    expect(classifyRequest('POST', '/api/v1/auth/login?x=1')).toBe('credential');
    expect(classifyRequest('GET', '/api/v1/clinics?page=1')).toBe('clinic');
  });
});
