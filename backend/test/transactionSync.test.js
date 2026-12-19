const test = require('node:test');
const assert = require('node:assert/strict');
const { publishUserSyncEvent, subscribeUser } = require('../utils/transactionSync');

test('sync events reach only the matching user and avoid echoing to the source tab', () => {
  const sourceMessages = [];
  const peerMessages = [];
  const otherUserMessages = [];
  const source = { write: (message) => sourceMessages.push(message) };
  const peer = { write: (message) => peerMessages.push(message) };
  const otherUser = { write: (message) => otherUserMessages.push(message) };
  const unsubscribeSource = subscribeUser('account-a', source, 'tab-source');
  const unsubscribePeer = subscribeUser('account-a', peer, 'tab-peer');
  const unsubscribeOther = subscribeUser('account-b', otherUser, 'tab-other');
  try {
    const event = publishUserSyncEvent('account-a', {
      entity: 'transaction',
      operation: 'created',
      recordId: 'record-1',
      originClientId: 'tab-source',
      payload: { id: 'record-1' },
    });
    assert.equal(sourceMessages.length, 0);
    assert.equal(peerMessages.length, 1);
    assert.equal(otherUserMessages.length, 0);
    assert.match(peerMessages[0], new RegExp(event.eventId));
    assert.match(peerMessages[0], /created/);
  } finally {
    unsubscribeSource();
    unsubscribePeer();
    unsubscribeOther();
  }
});
