(function () {
  const PLUGIN_ID = "dev.bbylifesrt.auto-react-self";
  const seenMessageIds = new Set();
  const reactedMessageIds = new Set();
  const MAX_SEEN_IDS = 500;

  let activeEmojis = [];
  let unsubscribeFlux = null;

  const getUnbound = () =>
    (typeof window !== "undefined" && window.unbound) ||
    (typeof globalThis !== "undefined" && globalThis.unbound) ||
    null;

  const getMetro = () => {
    const ub = getUnbound();
    return (ub && ub.api && ub.api.metro) || (ub && ub.metro) || null;
  };

  const getDispatcher = () => {
    const ub = getUnbound();
    const api = ub && ub.api;
    if (api && api.flux && typeof api.flux.subscribe === "function") return api.flux;
    const metro = getMetro();
    if (metro && typeof metro.findByProps === "function") {
      return metro.findByProps("dispatch", "subscribe");
    }
    return null;
  };

  const getMessageActions = () => {
    const metro = getMetro();
    if (metro && metro.api && metro.api.Messages) return metro.api.Messages;
    if (metro && typeof metro.findByProps === "function") {
      return (
        metro.findByProps("sendMessage", "deleteMessage") ||
        metro.findByProps("sendMessage", "receiveMessage") ||
        metro.findByProps("sendMessage")
      );
    }
    return null;
  };

  const getReactionActions = () => {
    const metro = getMetro();
    if (!metro || typeof metro.findByProps !== "function") return null;
    return (
      metro.findByProps("addReaction", "removeReaction") ||
      metro.findByProps("addReaction") ||
      null
    );
  };

  const getCurrentUserId = () => {
    const metro = getMetro();
    if (metro && typeof metro.findByProps === "function") {
      const userStore = metro.findByProps("getCurrentUser");
      const me = userStore && typeof userStore.getCurrentUser === "function" ? userStore.getCurrentUser() : null;
      if (me && me.id) return String(me.id);
    }
    return null;
  };

  const addBoundedId = (set, id) => {
    if (!id) return false;
    const key = String(id);
    if (set.has(key)) return true;
    set.add(key);
    if (set.size > MAX_SEEN_IDS) {
      const oldest = set.values().next().value;
      set.delete(oldest);
    }
    return false;
  };

  const sendBotNotice = (channelId, text) => {
    const messagesModule = getMessageActions();
    if (messagesModule && typeof messagesModule.sendBotMessage === "function" && channelId) {
      try {
        messagesModule.sendBotMessage(channelId, text);
      } catch (e) {}
    }
  };

  const deleteMessageSafe = (channelId, messageId) => {
    const messagesModule = getMessageActions();
    if (messagesModule && typeof messagesModule.deleteMessage === "function" && channelId && messageId) {
      try {
        messagesModule.deleteMessage(channelId, messageId);
      } catch (e) {}
    }
  };

  const parseEmojiList = (rawInput) => {
    if (!rawInput || typeof rawInput !== "string") return [];
    const cleaned = rawInput.trim();
    if (!cleaned) return [];

    const results = [];
    const seenKeys = new Set();
    const tokenRegex = /<a?:[a-zA-Z0-9_]+:\d+>|[^\s]+/g;
    let match;

    while ((match = tokenRegex.exec(cleaned)) !== null) {
      const token = match[0];
      const customMatch = token.match(/^<a?:([a-zA-Z0-9_]+):(\d+)>$/);
      const item = customMatch
        ? {
            key: `custom:${customMatch[2]}`,
            name: customMatch[1],
            id: customMatch[2],
            animated: token.startsWith("<a:"),
            label: token
          }
        : {
            key: `unicode:${token}`,
            name: token,
            id: null,
            animated: false,
            label: token
          };

      if (!seenKeys.has(item.key)) {
        seenKeys.add(item.key);
        results.push(item);
      }
    }

    return results;
  };

  const addSingleReaction = async (reactionModule, channelId, messageId, emojiObj) => {
    const emojiArg = emojiObj.id
      ? {
          id: emojiObj.id,
          name: emojiObj.name,
          animated: Boolean(emojiObj.animated)
        }
      : {
          name: emojiObj.name
        };

    try {
      await reactionModule.addReaction(channelId, messageId, emojiArg);
      return;
    } catch (err1) {}

    try {
      await reactionModule.addReaction(channelId, messageId, emojiArg, { burst: false });
    } catch (err2) {}
  };

  const reactInOrder = async (channelId, messageId, emojiList) => {
    if (!channelId || !messageId || !Array.isArray(emojiList) || emojiList.length === 0) return;
    if (addBoundedId(reactedMessageIds, messageId)) return;

    const reactionModule = getReactionActions();
    if (!reactionModule || typeof reactionModule.addReaction !== "function") return;

    for (const emojiObj of emojiList) {
      await addSingleReaction(reactionModule, channelId, messageId, emojiObj);
    }
  };

  const onMessageCreate = (event) => {
    if (!event || event.optimistic) return;
    const msg = event.message || event;
    if (!msg) return;

    const authorObj = msg.author || {};
    const authorId = authorObj.id ? String(authorObj.id) : null;
    const channelId = String(event.channelId || msg.channel_id || msg.channelId || "");
    const messageId = msg.id ? String(msg.id) : null;
    const content = typeof msg.content === "string" ? msg.content : "";
    const trimmed = content.trim();
    const lower = trimmed.toLowerCase();
    const myId = getCurrentUserId();

    if (!myId || authorId !== myId) return;

    if (lower === ".emojistop" || lower.startsWith(".emojistop ")) {
      if (messageId && addBoundedId(seenMessageIds, messageId)) return;
      activeEmojis = [];
      sendBotNotice(channelId, "Auto-react stopped.");
      deleteMessageSafe(channelId, messageId);
      return;
    }

    if (lower === ".setemoji" || lower.startsWith(".setemoji ")) {
      if (messageId && addBoundedId(seenMessageIds, messageId)) return;
      const emojiArgText = trimmed.slice(9).trim();
      const parsedList = parseEmojiList(emojiArgText);

      if (parsedList.length === 0) {
        sendBotNotice(channelId, "Usage: `.setemoji <emoji1> <emoji2> ...` — Stop with `.emojistop`.");
      } else {
        activeEmojis = parsedList;
        const labels = parsedList.map((e) => e.label).join(" ");
        sendBotNotice(channelId, `Auto-react order set (${parsedList.length}): ${labels}`);
      }
      deleteMessageSafe(channelId, messageId);
      return;
    }

    if (activeEmojis.length > 0 && messageId) {
      if (addBoundedId(seenMessageIds, messageId)) return;
      reactInOrder(channelId, messageId, activeEmojis);
    }
  };

  const detachListener = () => {
    if (typeof unsubscribeFlux === "function") {
      try {
        unsubscribeFlux();
      } catch (e) {}
      unsubscribeFlux = null;
    }
  };

  const attachListener = () => {
    detachListener();
    const dispatcher = getDispatcher();
    if (!dispatcher || typeof dispatcher.subscribe !== "function") return;
    dispatcher.subscribe("MESSAGE_CREATE", onMessageCreate);
    unsubscribeFlux = () => {
      if (typeof dispatcher.unsubscribe === "function") {
        dispatcher.unsubscribe("MESSAGE_CREATE", onMessageCreate);
      }
    };
  };

  const start = () => {
    attachListener();
  };

  const stop = () => {
    activeEmojis = [];
    seenMessageIds.clear();
    reactedMessageIds.clear();
    detachListener();
  };

  const pluginExports = {
    start,
    stop,
    onLoad: start,
    onUnload: stop
  };

  if (typeof globalThis !== "undefined") {
    globalThis.start = start;
    globalThis.stop = stop;
    globalThis.onLoad = start;
    globalThis.onUnload = stop;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = pluginExports;
  }

  start();
})();
