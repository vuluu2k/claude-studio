import { describe, expect, it } from 'vitest';

import { createUserInputLine } from './cli-protocol.js';

describe('createUserInputLine', () => {
  it('sends a plain text block when there is nothing attached', () => {
    expect(createUserInputLine('hello')).toEqual({
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: 'hello' }] },
    });
  });

  it('puts images before the text they are about', () => {
    // Documented guidance, and also what a person does: paste the screenshot,
    // then say what to do with it.
    const line = createUserInputLine('what colour is this?', [
      { mediaType: 'image/png', data: 'AAAA' },
    ]);

    expect(line.message.content.map((block) => block.type)).toEqual(['image', 'text']);
    expect(line.message.content[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'AAAA' },
    });
  });

  it('keeps several images in the order they were attached', () => {
    const line = createUserInputLine('compare these', [
      { mediaType: 'image/png', data: 'first' },
      { mediaType: 'image/jpeg', data: 'second' },
    ]);

    expect(line.message.content).toHaveLength(3);
    expect(line.message.content[0]).toMatchObject({ source: { data: 'first' } });
    expect(line.message.content[1]).toMatchObject({ source: { data: 'second' } });
    expect(line.message.content[2]).toEqual({ type: 'text', text: 'compare these' });
  });

  it('serialises to the shape the CLI accepted in the probe', () => {
    // Recorded against CLI 2.1.220: this line, with a 1×1 red PNG, came back
    // described as "Red". Asserting on the JSON rather than the object is the
    // point — what crosses the pipe is the contract.
    const json = JSON.stringify(
      createUserInputLine('hi', [{ mediaType: 'image/png', data: 'Zm8=' }]),
    );

    expect(JSON.parse(json)).toEqual({
      type: 'user',
      message: {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'Zm8=' } },
          { type: 'text', text: 'hi' },
        ],
      },
    });
  });
});
