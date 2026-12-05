/**
 * Which chat a pane keeps in the layout (#14), from its session's chat id and transcript (JSON rows): none ("") when
 * the session shows no chat, the chat once it has something in it, and no change (null) for a chat still empty: a
 * new chat has no file until its first message, and is gone once its session lets it go, so keeping it would reopen a
 * chat the server no longer has.
 */
export function keptChat(chatId, transcript) {
    if (chatId === "") return "";
    if (transcript === "" || transcript === "[]") return null;
    return chatId;
}
