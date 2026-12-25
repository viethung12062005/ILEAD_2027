/* Chat of a room or a tribe. */
export const CHAT_KINDS = ["room", "tribe"] as const;
export const CHAT_MAX = 500;
export const CHAT_PAGE = 50;

/* text is null when the writer deleted the message. */
export interface ChatMessage { id: string; n: number; at: number; name: string; committee: string; leader: boolean; mine: boolean; text: string | null }
/*
   GET    /chats/:group                 -> ChatPage   the newest 50
   GET    /chats/:group?before=<n>      -> ChatPage   50 older ones
   GET    /chats/:group?after=<rev>     -> ChatPage   everything written or deleted since; ask again while `more`
   PUT    /chats/:group/:id             { text }      sending it again changes nothing
   DELETE /chats/:group/:id                           only the writer
   POST   /chats/:group/:id/report                    shows this one message to the OC, as a help request of the person
   POST   /chats/:group/seen            { n }
   PUT    /chats/:group/muted           { muted }
*/
export interface ChatPage { messages: ChatMessage[]; rev: number; more: boolean; muted: boolean }
/* In the bootstrap, one for each room or tribe of this person. */
export interface ChatBrief { group: string; unread: number; muted: boolean; last: { n: number; name: string; mine: boolean; text: string; at: number } | null }
