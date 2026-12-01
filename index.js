(function () {
  const PLUGIN_ID = "dev.bbylifesrt.auto-react-self";
  const seenMessageIds = new Set();
  const MAX_SEEN_IDS = 500;

  let activeEmoji = null;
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

  const markMessageSeen = (messageId) => {
    if (!messageId) return false;
    const key = String(messageId);
    if (seenMessageIds.has(key)) return true;
    seenMessageIds.add(key);
    if (seenMessageIds.size > MAX_SEEN_IDS) {
      const oldest = seenMessageIds.values().next().value;
      seenMessageIds.delete(oldest);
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

  const parseEmojiInput = (rawInput) => {
    if (!rawInput || typeof rawInput !== "string") return null;
    const cleaned = rawInput.trim();
    if (!cleaned) return null;

    const customMatch = cleaned.match(/^<a?:([a-zA-Z0-9_]+):(\d+)>$/);
    if (customMatch) {
      return {
        name: customMatch[1],
        id: customMatch[2],
        animated: cleaned.startsWith("<a:"),
        label: cleaned
      };
    }

    const token = cleaned.split(/\s+/)[0];
    return {
      name: token,
      id: null,
      animated: false,
      label: token
    };
  };

  const reactToMessage = async (channelId, messageId, emojiObj) => {
    if (!channelId || !messageId || !emojiObj) return;
    const reactionModule = getReactionActions();
    if (!reactionModule || typeof reactionModule.addReaction !== "function") return;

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
    } catch (err1) {
      try {
        await reactionModule.addReaction(channelId, messageId, emojiArg, { burst: false });
      } catch (err2) {}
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
      if (messageId && markMessageSeen(messageId)) return;
      activeEmoji = null;
      sendBotNotice(channelId, "Auto-react stopped.");
      deleteMessageSafe(channelId, messageId);
      return;
    }

    if (lower === ".setemoji" || lower.startsWith(".setemoji ")) {
      if (messageId && markMessageSeen(messageId)) return;
      const emojiArgText = trimmed.slice(9).trim();
      const parsed = parseEmojiInput(emojiArgText);

      if (!parsed) {
        sendBotNotice(channelId, "Usage: `.setemoji <emoji>` — Stop with `.emojistop`.");
      } else {
        activeEmoji = parsed;
        sendBotNotice(channelId, `Auto-react set to ${parsed.label}.`);
      }
      deleteMessageSafe(channelId, messageId);
      return;
    }

    if (activeEmoji && messageId) {
      if (markMessageSeen(messageId)) return;
      reactToMessage(channelId, messageId, activeEmoji);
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
    activeEmoji = null;
    seenMessageIds.clear();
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
