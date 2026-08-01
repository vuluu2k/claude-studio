import { describe, expect, it } from 'vitest';

import {
  buildPermissionError,
  buildPermissionResponse,
  parsePermissionRequest,
} from './control-protocol.js';

/** Captured verbatim from probe V6 against CLI 2.1.220. */
const REAL_REQUEST = JSON.stringify({
  type: 'control_request',
  request_id: 'req_1',
  request: {
    subtype: 'can_use_tool',
    tool_name: 'Edit',
    input: {
      file_path: '/tmp/probe.txt',
      old_string: 'the value is alpha',
      new_string: 'the value is beta',
      replace_all: false,
    },
  },
});

describe('parsePermissionRequest', () => {
  it('reads a real captured request', () => {
    const request = parsePermissionRequest(REAL_REQUEST);

    expect(request?.requestId).toBe('req_1');
    expect(request?.toolName).toBe('Edit');
    expect(request?.input['old_string']).toBe('the value is alpha');
  });

  it('keeps the input untouched, including fields it does not understand', () => {
    // The host renders a diff from these; dropping an unknown key would mean
    // answering allow with an input the CLI no longer recognises.
    const request = parsePermissionRequest(REAL_REQUEST);

    expect(request?.input).toEqual({
      file_path: '/tmp/probe.txt',
      old_string: 'the value is alpha',
      new_string: 'the value is beta',
      replace_all: false,
    });
  });

  it('ignores ordinary stream lines', () => {
    expect(parsePermissionRequest('{"type":"assistant","message":{}}')).toBeUndefined();
    expect(parsePermissionRequest('{"type":"result","subtype":"success"}')).toBeUndefined();
  });

  it('ignores an unparseable line rather than throwing', () => {
    // The engine feeds every stdout line through this; a throw here would take
    // down the run over a truncated write.
    expect(parsePermissionRequest('{not json')).toBeUndefined();
    expect(parsePermissionRequest('')).toBeUndefined();
  });

  it('ignores control requests of other subtypes', () => {
    // Answering a shape we do not understand is worse than letting it time out.
    const other = JSON.stringify({
      type: 'control_request',
      request_id: 'r',
      request: { subtype: 'initialize' },
    });

    expect(parsePermissionRequest(other)).toBeUndefined();
  });

  it('ignores a request with no id, which could never be answered', () => {
    const headless = JSON.stringify({
      type: 'control_request',
      request: { subtype: 'can_use_tool', tool_name: 'Edit' },
    });

    expect(parsePermissionRequest(headless)).toBeUndefined();
  });

  it('ignores a request with no tool name', () => {
    const nameless = JSON.stringify({
      type: 'control_request',
      request_id: 'r',
      request: { subtype: 'can_use_tool', input: {} },
    });

    expect(parsePermissionRequest(nameless)).toBeUndefined();
  });

  it('defaults a missing input to an empty object rather than failing', () => {
    const bare = JSON.stringify({
      type: 'control_request',
      request_id: 'r',
      request: { subtype: 'can_use_tool', tool_name: 'Bash' },
    });

    expect(parsePermissionRequest(bare)?.input).toEqual({});
  });

  it('rejects an array where an object belongs', () => {
    const wrong = JSON.stringify({
      type: 'control_request',
      request_id: 'r',
      request: ['can_use_tool'],
    });

    expect(parsePermissionRequest(wrong)).toBeUndefined();
  });
});

describe('buildPermissionResponse', () => {
  it('builds the allow line the CLI accepted in the probe', () => {
    const line = buildPermissionResponse('req_1', { behavior: 'allow' });

    expect(JSON.parse(line)).toEqual({
      type: 'control_response',
      response: { subtype: 'success', request_id: 'req_1', response: { behavior: 'allow' } },
    });
  });

  it('is newline-terminated, since the CLI reads stdin by line', () => {
    expect(buildPermissionResponse('r', { behavior: 'allow' }).endsWith('\n')).toBe(true);
  });

  it('carries updatedInput through, which the CLI treats as authoritative', () => {
    const line = buildPermissionResponse('r', {
      behavior: 'allow',
      updatedInput: { new_string: 'gamma' },
    });

    const parsed = JSON.parse(line) as {
      response: { response: { updatedInput: Record<string, unknown> } };
    };
    expect(parsed.response.response.updatedInput).toEqual({ new_string: 'gamma' });
  });

  it('carries the denial message, which is what the model is shown', () => {
    const line = buildPermissionResponse('r', {
      behavior: 'deny',
      message: 'The user rejected this edit.',
    });

    const parsed = JSON.parse(line) as { response: { response: unknown } };
    expect(parsed.response.response).toEqual({
      behavior: 'deny',
      message: 'The user rejected this edit.',
    });
  });
});

describe('buildPermissionError', () => {
  it('reports an error subtype, which is not the same as a denial', () => {
    // Deny is the user's answer and the model is told so. This says the
    // question could not be put to anyone at all.
    const line = buildPermissionError('r', 'sidebar closed');

    expect(JSON.parse(line)).toEqual({
      type: 'control_response',
      response: { subtype: 'error', request_id: 'r', error: 'sidebar closed' },
    });
  });
});
