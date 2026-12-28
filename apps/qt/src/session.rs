//! The app's link to its server for QML: whether it is paired, connected or offline, the server's address, what went
//! wrong, the launch folder's chats, and the chat open in the window: its rows as the transcript list draws them, and
//! whether omp works in it. The work runs on a Tokio runtime (`omp_core`); each result is handed to the Qt thread
//! (`cxx_qt::Threading`), where the properties change and QML redraws.
//!
//! - At start the server and key are read from the keyring: with one the app connects, without one it shows pairing.
//! - A lost link is tried again after `Backoff`'s wait; a refusal as not paired (the pairing was ended on another
//!   device) forgets the key and shows pairing with the reason. The chat open in the window is followed again once
//!   the link is back.
//! - Pairing with a one-time code keeps the key in the keyring, then connects.
//! - A chat is followed by its events (`omp_core::follow`); its rows go to QML at most every 50 ms while a reply
//!   streams. A turn's end reads the file again, so its messages carry omp's ids.

#[cxx_qt::bridge]
pub mod qobject {
    unsafe extern "C++" {
        include!("cxx-qt-lib/qstring.h");
        type QString = cxx_qt_lib::QString;
        include!("cxx-qt-lib/qstringlist.h");
        type QStringList = cxx_qt_lib::QStringList;
    }

    extern "RustQt" {
        #[qobject]
        #[qml_element]
        /// "starting", "unpaired", "pairing", "connecting", "connected" or "offline".
        #[qproperty(QString, state)]
        /// The paired server's address, empty when there is none.
        #[qproperty(QString, server)]
        /// What went wrong last, in words for the person; empty when nothing did.
        #[qproperty(QString, problem)]
        /// The chosen folder's chats as JSON (`[{id, title, updatedAt, running, sessionFile}]`), newest first.
        #[qproperty(QString, chats)]
        /// The chat list's sections as JSON (`omp_core::chat_list`): `[{label, rows: [{id, title, mark, pinned, stop,
        /// menu, sessionFile, place?, folder?}]}]`.
        #[qproperty(QString, chat_list, cxx_name = "chatList")]
        /// The chat list's folded sections, by name (JSON list), kept on this computer.
        #[qproperty(QString, folded_sections, cxx_name = "foldedSections")]
        /// The chats that had helpers (omp's subagents) in the last day (`helpers` of the status hub, JSON: `[{threadId,
        /// sessionFile, working, recent}]`); empty for none, or on a server that does not say (`host.helpers`).
        #[qproperty(QString, helpers)]
        /// The chats whose helpers are unfolded in the list (a JSON list of ids, kept on this computer).
        #[qproperty(QString, unfolded_helpers, cxx_name = "unfoldedHelpers")]
        /// What a log's session (`startLog`) knows of the log it shows (JSON, `{file, whole, model, brief, briefProblem}`):
        /// whether it is read from its beginning, the last model it names, and what its helper was told; empty before it is
        /// read.
        #[qproperty(QString, agent_log, cxx_name = "agentLog")]
        /// The file a link opened in the viewer (`omp_core::files`), as JSON: `{state: "reading"|"shown"|"failed",
        /// folder, path, name, viewer: "text"|"markdown"|"html"|"image"|"pdf"|"pages"|"audio"|"video"|"table"|"json"|
        /// "notebook"|"archive"|"other", size, text?, from?, image?, pdf?, media?, cut?, foreign?, making?, sheets?, why?,
        /// readOnly?, error?}`; empty when none is open. A table's, a JSON file's and a notebook's text is in it only when it
        /// can be edited (`viewedText`).
        #[qproperty(QString, viewed_file, cxx_name = "viewedFile")]
        /// The colours of the source it shows (`omp_core::files::colouring`), as JSON; empty for none, and until they are
        /// there: a long source's come after its words.
        #[qproperty(QString, viewed_colours, cxx_name = "viewedColours")]
        /// What is in the table, JSON, notebook or archive it shows (`omp_core::previews`, `tools/reader.ts`), as JSON; empty for
        /// any other file.
        #[qproperty(QString, viewed_parts, cxx_name = "viewedParts")]
        /// What the line above the message box shows, and the toast (`omp_core::chat::Status`), as JSON:
        /// `{activity: {label, since} | null, pausedAt, continuing, toast: {id, text, tone} | null, continuesAt,
        /// usagePause: {percent, hold} | null}`.
        #[qproperty(QString, chat_status, cxx_name = "chatStatus")]
        /// What the side panels show of the open chat (`omp_core::details::Details::view`), as JSON: `{todos: [{name,
        /// tasks: [{content, status}]}], goal: {objective, status, tokensUsed, tokenBudget?, timeUsedSeconds} | null,
        /// agents: [SubagentSnapshot]}`.
        #[qproperty(QString, chat_details, cxx_name = "chatDetails")]
        /// The open chat's side questions (omp's `/btw`, `omp_core::btw::Btw::view`), as JSON: `{records: [BtwRecord] |
        /// null, selected: id | null, problem: string | null}`.
        #[qproperty(QString, side_questions, cxx_name = "sideQuestions")]
        /// Why the goal's last operation failed; empty when it did not.
        #[qproperty(QString, goal_problem, cxx_name = "goalProblem")]
        /// The open chat's background jobs as `get_jobs` read them last, as JSON: `{jobs: {running, recent} | null,
        /// problem: string | null, older: bool}` (`older`: the server predates the job methods); empty before a read.
        #[qproperty(QString, chat_jobs, cxx_name = "chatJobs")]
        /// One job as `inspect_job` read it, as JSON: `{id, job: JobDetail | null}` or `{id, problem}`; empty for none.
        #[qproperty(QString, job_detail, cxx_name = "jobDetail")]
        /// What Pause all chats or Resume all came to, as JSON `{text, failed}`; empty before either.
        #[qproperty(QString, pause_all_said, cxx_name = "pauseAllSaid")]
        /// The open chat's numbers (`readUsage`), as JSON: `{usage: {stats, tokensPerSecond}}` or `{problem}`; empty
        /// before a read.
        #[qproperty(QString, chat_usage, cxx_name = "chatUsage")]
        /// The chat's whole history in omp's statistics (`readWholeChat`), as JSON: `{file, chat: StatsChat | null}` or
        /// `{file, problem}`; empty before a read.
        #[qproperty(QString, whole_chat, cxx_name = "wholeChat")]
        /// The accounts' usage limits, followed from connect time, as JSON: `{result: UsageLimitsResult}` or
        /// `{problem}`; empty before the first read.
        #[qproperty(QString, usage_limits, cxx_name = "usageLimits")]
        /// omp's saved secrets (`A1.secretStore`), followed from connect time, as JSON: `{result: SecretsList}` or
        /// `{problem}`; empty before the first read. Never a value: those come one at a time (`portCall` `reveal`).
        #[qproperty(QString, secrets)]
        /// Voice input's settings (`A1.speechToText` `settings`), followed from connect time as the web's
        /// `useVoiceSettings`, as JSON (the port's answer); empty before the first read or on a server without voice.
        #[qproperty(QString, speech_settings, cxx_name = "speechSettings")]
        /// What the server says it can do (its capabilities, as the contracts name them); while it is away, what it said
        /// last. `host.chat-folder`: it gives the folder of any chat, so a Workbench box takes files (`attachToBox`).
        #[qproperty(QStringList, server_can, cxx_name = "serverCan")]
        /// The chat's part of its provider's 5-hour window and its budget (`readUsageParts`), as JSON: `{shares,
        /// budget}` (`budget` a percent or null) or `{problem}`; empty before a read.
        #[qproperty(QString, usage_parts, cxx_name = "usageParts")]
        /// What the last change from the Usage panel came to, as JSON: `{what, chats?, problem?}` (`what`: "pause",
        /// "budget" or "provider:<id>").
        #[qproperty(QString, usage_said, cxx_name = "usageSaid")]
        /// The services listening on the server's machine and the shares (`A0.shares.list`), as JSON: `{list}` or
        /// `{problem: {code, message}}`; empty before a read.
        #[qproperty(QString, shares)]
        /// What the last Share or Stop sharing came to, as JSON `{text, failed}`.
        #[qproperty(QString, shares_said, cxx_name = "sharesSaid")]
        /// omp's settings in force for the Settings page's scope (`followConfig`), as JSON: `{folder, loaded, problem,
        /// entries}`, the entries by key as the config store gives them; empty while the page is closed.
        #[qproperty(QString, config)]
        /// What the last write from the Settings page came to, as JSON `{key, text, failed}`.
        #[qproperty(QString, config_said, cxx_name = "configSaid")]
        /// The sidebar's chosen folder, where New chat starts one.
        #[qproperty(QString, folder)]
        /// The chat open in the window; empty for none (a new chat starts with the first message).
        #[qproperty(QString, chat_id, cxx_name = "chatId")]
        /// The open chat's rows as the transcript list draws them (JSON, `omp_core::view`).
        #[qproperty(QString, transcript)]
        /// "none", "opening", "open" or "failed".
        #[qproperty(QString, chat_state, cxx_name = "chatState")]
        /// The chat shown is a new one (New chat, Ctrl+O).
        #[qproperty(bool, fresh)]
        /// What went wrong with the open chat (opening it, sending), in words for the person.
        #[qproperty(QString, chat_problem, cxx_name = "chatProblem")]
        /// omp works in the open chat.
        #[qproperty(bool, working)]
        /// The open chat's file holds messages older than those shown.
        #[qproperty(bool, has_older, cxx_name = "hasOlder")]
        /// Older messages are being read.
        #[qproperty(bool, loading_older, cxx_name = "loadingOlder")]
        /// What the person can do about a chat that could not open: "reopen", "new-chat", or empty.
        #[qproperty(QString, chat_action, cxx_name = "chatAction")]
        /// What omp waits on in the open chat, oldest first, as the card draws it (JSON, `omp_core::asks`).
        #[qproperty(QString, asks)]
        /// The open chat's model (JSON `{provider, id, name}`), empty before omp names it.
        #[qproperty(QString, model)]
        /// The open chat's thinking level ("off", "low", …), empty when the model has none.
        #[qproperty(QString, thinking)]
        /// The model menu (JSON: `sections`, `hidden`, each model with `key`, `starred`, `hidden`), empty while read.
        #[qproperty(QString, model_menu, cxx_name = "modelMenu")]
        /// The thinking levels omp offers for the chat's model (JSON list), empty while read.
        #[qproperty(QString, levels)]
        /// The live model's role (`slow`, `default`, …), empty when it is none of omp's roles.
        #[qproperty(QString, role)]
        /// The roles omp switches between, each with its model and level (JSON list of `RoleModel`).
        #[qproperty(QString, roles)]
        /// omp's plan mode in the chat (JSON `{enabled, available}`), empty before it is read.
        #[qproperty(QString, plan)]
        /// The plan waiting for review, as `{planFilePath, title}`, empty when none is waiting.
        #[qproperty(QString, proposal)]
        /// The plan being reviewed and why reading it failed.
        #[qproperty(QString, plan_content, cxx_name = "planContent")]
        #[qproperty(QString, plan_problem, cxx_name = "planProblem")]
        /// The extension widgets next to the message box, as JSON in the order they were set.
        #[qproperty(QString, widgets)]
        /// The messages that wait for the open chat's reply, and those on their way there (JSON, `queued::rows`), empty
        /// with none.
        #[qproperty(QString, queue)]
        /// Workbench's list (`WorkThreadList` JSON), empty until read; every thread's id in it, for the ids named in texts
        /// (`threads.mjs` `knownIds`), and how many of them wait on the person: most of the window needs only these, and
        /// each reading of the whole list costs the window's thread a halt.
        #[qproperty(QString, threads)]
        #[qproperty(QString, thread_ids, cxx_name = "threadIds")]
        #[qproperty(i32, threads_waiting, cxx_name = "threadsWaiting")]
        /// When each open thread's work is there, as its chat said (`thread-etas` of the status hub, JSON: `{id: {at,
        /// was?}}`); empty on a server that keeps none.
        #[qproperty(QString, thread_etas, cxx_name = "threadEtas")]
        /// When the providers' sign-ins end (`sign-ins` of the status hub, JSON: `[{provider, name, endsAt}]`); empty on a
        /// server that does not say.
        #[qproperty(QString, sign_in_ends, cxx_name = "signInEnds")]
        /// The threads chats share (`thread-shares` of the status hub, JSON: `{id: {with: [chat], steps?: {name: chat}}}`);
        /// empty on a server that shares none (`host.threads-shared`).
        #[qproperty(QString, thread_shares, cxx_name = "threadShares")]
        /// What each question that waits in a thread needs of the person (`question-types` of the status hub, JSON: `{thread:
        /// {"ask/question": "decide" | "tell" | "do"}}`); empty on a server that does not sort them (`host.question-types`).
        #[qproperty(QString, question_types, cxx_name = "questionTypes")]
        /// The questions that go ahead by themselves (`question-clocks` of the status hub, JSON: `{thread: {"ask/question":
        /// {at, pick, undo}}}`); `{}` or empty for none.
        #[qproperty(QString, question_clocks, cxx_name = "questionClocks")]
        /// The agents, each with its open jobs (`agents` of the status hub, `AgentsResult`); `null` on a server that has none
        /// (`host.agents`), empty until it has said.
        #[qproperty(QString, agents)]
        /// What was pressed on the pages and is on its way to the server (`press`), in its order: `[{kind, on, makes}]`, with
        /// `on` an item of the `kind` and `makes` what it is from the press on (`pressed.mjs`); empty for none.
        #[qproperty(QString, presses)]
        /// The Workbench thread shown (JSON `{summary, entries}`), empty while it is read or none is shown: the side
        /// panel's, the dashboard's, which shows one of its own beside it, and that of the round of questions over both.
        #[qproperty(QString, thread)]
        #[qproperty(QString, dashboard_thread, cxx_name = "dashboardThread")]
        #[qproperty(QString, round_thread, cxx_name = "roundThread")]
        /// The questions whose answer is on its way (`post`): their keys, `<thread>:<ask>:<question>`, with spaces between.
        #[qproperty(QString, answers_going, cxx_name = "answersGoing")]
        /// Why Workbench's list could not be read, empty when it was.
        #[qproperty(QString, threads_problem, cxx_name = "threadsProblem")]
        /// The search by meaning for the chat list's words (JSON `{query, kind, matches | message}`, `kind` one of
        /// `searching`, `off`, `found`, `failed`), empty while nothing is searched.
        #[qproperty(QString, meaning)]
        /// A search of the chat list reads the chats past its first page (`searchOlderChats`).
        #[qproperty(bool, reading_older, cxx_name = "readingOlder")]
        /// Whether this computer can serve the app itself (its server runs, or the omp-app command is here).
        #[qproperty(bool, local_available, cxx_name = "localAvailable")]
        /// A window made beside the first: it begins with a new chat, and its places go with it.
        #[qproperty(bool, another)]
        /// The requests to pair waiting for an answer (JSON, `A0.devices`' `requests`).
        #[qproperty(QString, pairing_requests, cxx_name = "pairingRequests")]
        /// While this app asks a paired device to allow it (`askToPair`): the six digits that device shows; empty else.
        #[qproperty(QString, ask_digits, cxx_name = "askDigits")]
        /// This computer's agent access as the tray says it ("Agent access on · 1 h 42 min left"), empty while off.
        #[qproperty(QString, access_tray, cxx_name = "accessTray")]
        /// The attention inbox (JSON rows `{threadId, sessionFile, title, state, reason, at}`, `omp_core::inbox`): the
        /// chats waiting for you, then what runs settled with while you were elsewhere; empty before the first read.
        #[qproperty(QString, inbox)]
        /// What the window's middle shows (JSON `{kind, id, back, forward, panel}`: `chat` with its id, `new` or
        /// `dashboard`; whether there is a step back and one forward; the side panel beside it).
        #[qproperty(QString, place)]
        /// The computers this server lists for agent access (JSON, `A0.deviceAccess`' `machines`), and why they could
        /// not be read.
        #[qproperty(QString, machines)]
        #[qproperty(QString, machines_problem, cxx_name = "machinesProblem")]
        /// The look every device shares (JSON, `A1.appLookStore`'s `look`: theme mode, light and dark themes, style,
        /// whether tool runs group); empty until read, and on a server without it.
        #[qproperty(QString, look)]
        /// Whose look `look` is: `global` (every device's, kept by the server) or `device` (this computer's own).
        #[qproperty(QString, look_scope, cxx_name = "lookScope")]
        /// This desktop app's version; the newer release it can update to (empty for none), and why an update failed.
        #[qproperty(QString, app_version, cxx_name = "appVersion")]
        #[qproperty(QString, app_update, cxx_name = "appUpdate")]
        #[qproperty(QString, update_problem, cxx_name = "updateProblem")]
        /// What the server checks the person's own words with, when it is another than this computer knows: it was replaced
        /// there. Empty while it is the same (`takeMark` knows the new one from then on).
        #[qproperty(QString, other_mark, cxx_name = "otherMark")]
        /// The desktop app's package on its way while it updates (JSON `{received, total}`, `total` null when the
        /// release did not say), empty otherwise.
        #[qproperty(QString, app_update_progress, cxx_name = "appUpdateProgress")]
        /// The server's updates (JSON, `A0.app.appUpdates`), empty until read; and its update's download while one
        /// goes on (JSON, `A0.app.appUpdateProgress`), empty when there is none or the server is older than it.
        #[qproperty(QString, server_updates, cxx_name = "serverUpdates")]
        #[qproperty(QString, server_update_progress, cxx_name = "serverUpdateProgress")]
        /// The message box's attachments (JSON `{pictures: [{id, name, thumb}], files: [{id, name, size, progress, own}]}`):
        /// pictures go with the next message; files are in the chat's folder, or on their way (`progress` 0 to 1).
        #[qproperty(QString, attachments)]
        /// omp's `/` commands for the open chat (JSON list, as `get_available_commands` gives them), empty until read;
        /// and the chat folder's files found for an `@` mention (JSON `{query, found: [{path, kind}]}`).
        #[qproperty(QString, commands)]
        #[qproperty(QString, found_files, cxx_name = "foundFiles")]
        // Folder menu: the server's home when known, the fallback notice, and the open chat's own folder.
        #[qproperty(QString, server_home, cxx_name = "serverHome")]
        #[qproperty(QString, folder_notice, cxx_name = "folderNotice")]
        #[qproperty(QString, chat_folder, cxx_name = "chatFolder")]
        /// A watched browser page as a JPEG data URL, empty when no page is watched.
        #[qproperty(QString, browser_frame, cxx_name = "browserFrame")]
        /// "starting" or "on" while this computer carries its browser relay to the shown server.
        #[qproperty(QString, relay_carrying, cxx_name = "relayCarrying")]
        /// Why carrying this computer's browser failed; empty otherwise.
        #[qproperty(QString, relay_problem, cxx_name = "relayProblem")]
        type Session = super::SessionRust;


        /// Makes the reconnect loop try at once, instead of waiting out its backoff.
        #[qinvokable]
        #[cxx_name = "reconnectNow"]
        fn reconnect_now(self: Pin<&mut Session>);

        /// Reads the keyring and connects, or shows pairing.
        #[qinvokable]
        fn start(self: Pin<&mut Session>);

        /// A session that follows a helper's log only (`followAgent`), over the link a window has to `server`: none of the
        /// window's lists, chats, Workbench, devices or update checks.
        #[qinvokable]
        #[cxx_name = "startLog"]
        fn start_log(self: Pin<&mut Session>, server: &QString);

        /// Pairs with the server at `address` with a one-time `code`.
        #[qinvokable]
        #[cxx_name = "pairWithCode"]
        fn pair_with_code(self: Pin<&mut Session>, address: &QString, code: &QString);

        /// Asks the paired devices of the server at `address` to allow this one (the web's Ask to pair); `askDigits`
        /// shows the digits they show, and the window opens the server once one allows it.
        #[qinvokable]
        #[cxx_name = "askToPair"]
        fn ask_to_pair(self: Pin<&mut Session>, address: &QString);

        /// Stops asking to pair (`askToPair`).
        #[qinvokable]
        #[cxx_name = "cancelAsk"]
        fn cancel_ask(self: Pin<&mut Session>);

        /// Adds the server at `address` with a one-time `code` from it, while this window stays on its server until the
        /// code is taken (`serverAdded`) or refused (`serverAddFailed`).
        #[qinvokable]
        #[cxx_name = "addServer"]
        fn add_server(self: Pin<&mut Session>, address: &QString, code: &QString);

        /// Forgets the server and its key, and shows pairing.
        #[qinvokable]
        fn forget(self: Pin<&mut Session>);

        /// Lets the server go for good: the window is closing for another one (it moved to another server, which a new
        /// window shows fresh, as the web's window loads the other server's page).
        #[qinvokable]
        fn leave(self: Pin<&mut Session>);

        /// Reads the servers this computer paired with (`serversRead`).
        #[qinvokable]
        #[cxx_name = "readServers"]
        fn read_servers(self: Pin<&mut Session>);

        /// Moves the window to another server this computer paired with (the web desktop window's server menu).
        #[qinvokable]
        #[cxx_name = "switchServer"]
        fn switch_server(self: Pin<&mut Session>, origin: &QString);

        /// Names a server this computer paired with; empty takes the name away.
        #[qinvokable]
        #[cxx_name = "renameServer"]
        fn rename_server(self: Pin<&mut Session>, origin: &QString, name: &QString);

        /// Forgets a server this computer paired with (and its key); the one shown is forgotten as `forget` does.
        #[qinvokable]
        #[cxx_name = "forgetServer"]
        fn forget_server(self: Pin<&mut Session>, origin: &QString);

        /// Asks whether a server answers now (`serverChecked`).
        #[qinvokable]
        #[cxx_name = "checkServer"]
        fn check_server(self: Pin<&mut Session>, origin: &QString);

        /// Opens a chat of the list in the window (its file, when known, is read while the open runs).
        #[qinvokable]
        #[cxx_name = "openChat"]
        fn open_chat(self: Pin<&mut Session>, id: &QString, session_file: &QString);

        /// Shows an empty chat: the next message starts a new one in the chosen folder.
        #[qinvokable]
        #[cxx_name = "newChat"]
        fn new_chat(self: Pin<&mut Session>);

        /// Shows the dashboard; the chat stays open under it.
        #[qinvokable]
        #[cxx_name = "openDashboard"]
        fn open_dashboard(self: Pin<&mut Session>);

        /// Shows an agent's page; the chat stays open under it.
        #[qinvokable]
        #[cxx_name = "openAgent"]
        fn open_agent(self: Pin<&mut Session>, id: &QString);

        /// Shows one of a chat's helpers, `id` with its transcript `file` ("" while that is not known); its chat is open under it.
        #[qinvokable]
        #[cxx_name = "openHelper"]
        fn open_helper(self: Pin<&mut Session>, chat: &QString, chat_file: &QString, id: &QString, file: &QString);

        /// From a helper back to its chat.
        #[qinvokable]
        #[cxx_name = "leaveHelper"]
        fn leave_helper(self: Pin<&mut Session>);

        /// An agent was deleted here: no window stands at its page, or goes back to it.
        #[qinvokable]
        #[cxx_name = "agentGone"]
        fn agent_gone(self: &Session, id: &QString);

        /// The place before this one, or the one gone back from, as a browser's.
        #[qinvokable]
        #[cxx_name = "goBack"]
        fn go_back(self: Pin<&mut Session>);
        #[qinvokable]
        #[cxx_name = "goForward"]
        fn go_forward(self: Pin<&mut Session>);

        /// Shows the place the window was at with this server.
        #[qinvokable]
        #[cxx_name = "restorePlace"]
        fn restore_place(self: Pin<&mut Session>);

        /// Sends a message to the open chat (a new chat when none is open); while omp works it steers the reply, or
        /// with `follow_up` waits behind it (Ctrl+Enter).
        #[qinvokable]
        fn send(self: Pin<&mut Session>, text: &QString, follow_up: bool);

        /// Takes a queued message back (`queue`: "steering" or "followUp") into the box: it comes as `restored`, with its
        /// pictures, unless omp delivered it meanwhile.
        #[qinvokable]
        #[cxx_name = "takeQueued"]
        fn take_queued(self: Pin<&mut Session>, message: &QString, queue: &QString);

        /// Reads the open chat's next older messages in front of those shown (the list asks near its top).
        #[qinvokable]
        #[cxx_name = "loadOlder"]
        fn load_older(self: Pin<&mut Session>);

        /// Reads whole the result of a call (its id) whose card opened while the window brought it cut.
        #[qinvokable]
        #[cxx_name = "readWhole"]
        fn read_whole(self: Pin<&mut Session>, call_id: &QString);

        /// The chat is open on the server, again too after a lost link: what waited to be read can be.
        #[qsignal]
        #[cxx_name = "chatOpened"]
        fn chat_opened(self: Pin<&mut Session>);

        /// What was asked for whole (a call's id, an entry's) could not be read.
        #[qsignal]
        #[cxx_name = "stepUnread"]
        fn step_unread(self: Pin<&mut Session>, id: QString);

        /// Reads an entry of the chat's file whole (its id): its thinking or a long notice was opened, which the window
        /// left out (`WholeEntry.qml`).
        #[qinvokable]
        #[cxx_name = "readEntry"]
        fn read_entry(self: Pin<&mut Session>, id: &QString);

        /// Shows a long message's row (its key) with the rest it was left without (`more`).
        #[qinvokable]
        #[cxx_name = "showWhole"]
        fn show_whole(self: Pin<&mut Session>, key: &QString);

        /// Gives the whole text of a long message's row (its key) for the clipboard (`copyReady`).
        #[qinvokable]
        #[cxx_name = "copyWhole"]
        fn copy_whole(self: Pin<&mut Session>, key: &QString);

        #[qsignal]
        #[cxx_name = "copyReady"]
        fn copy_ready(self: Pin<&mut Session>, text: QString);

        /// Opens again the chat that could not open (its Try again).
        #[qinvokable]
        fn reopen(self: Pin<&mut Session>);

        /// Answers the dialog `id` with `answer` (its JSON, in the dialog's shape).
        #[qinvokable]
        fn answer(self: Pin<&mut Session>, id: &QString, answer: &QString);

        /// Stops omp's reply as its Escape does; the messages still queued come back to the box (`restored`).
        #[qinvokable]
        fn stop(self: Pin<&mut Session>);

        /// Messages given back to the box (Stop's queue, an edited message): JSON `[{text, images}]`, each text as typed
        /// (what a side panel added taken off, a notice left out). None for an Edit omp turned down.
        #[qsignal]
        fn restored(self: Pin<&mut Session>, messages: QString);

        /// A side question asked with `askBtw` was taken (`problem` empty) or not: `fromBox` when the message box asked it.
        #[qsignal]
        #[cxx_name = "btwAsked"]
        fn btw_asked(self: Pin<&mut Session>, from_box: bool, problem: QString);

        /// What a `hostRequest` came to: its tag, whether it failed, and omp's answer as JSON (the failure's words when it
        /// failed).
        #[qsignal]
        #[cxx_name = "hostAnswered"]
        fn host_answered(self: Pin<&mut Session>, tag: QString, failed: bool, answer: QString);

        /// A share's one-time address (`A0.shares.open`): `url` empty while there is none, `ended` once the share has.
        /// The servers this computer paired with, read by `readServers`: JSON `{current, servers: [{origin, name}]}`
        /// (`name` null where none was given; `current` the origin this window shows).
        #[qsignal]
        #[cxx_name = "serversRead"]
        fn servers_read(self: Pin<&mut Session>, servers: QString);

        /// Add a server's code was refused, or its server could not be reached: what to tell the person.
        #[qsignal]
        #[cxx_name = "serverAddFailed"]
        fn server_add_failed(self: Pin<&mut Session>, words: QString);

        /// Add a server's code was taken: the window opens that server now.
        #[qsignal]
        #[cxx_name = "serverAdded"]
        fn server_added(self: Pin<&mut Session>);

        /// omp's questions or the to-do list changed (and once on each connection): what waits on the dashboard is read
        /// again (`A0.questions`, `A0.todos` changed).
        #[qsignal]
        #[cxx_name = "waitingChanged"]
        fn waiting_changed(self: Pin<&mut Session>);

        /// An agent or a job of its changed, on this device or another; an empty id: any of them may have, as the link is new.
        #[qsignal]
        #[cxx_name = "agentChanged"]
        fn agent_changed(self: Pin<&mut Session>, id: QString);

        /// A watch was added, ended or stopped (and once on each connection): the settings read them again (`A0.watches`).
        #[qsignal]
        #[cxx_name = "watchesChanged"]
        fn watches_changed(self: Pin<&mut Session>);

        /// What needs the person's yes was saved anew (and once on each connection): the settings read it again (`A0.yourYes`).
        #[qsignal]
        #[cxx_name = "yourYesChanged"]
        fn your_yes_changed(self: Pin<&mut Session>);

        /// A message to all was sent or taken back, or somebody got one (and once on each connection): its dialog reads
        /// them again (`A0.broadcasts`).
        #[qsignal]
        #[cxx_name = "broadcastsChanged"]
        fn broadcasts_changed(self: Pin<&mut Session>);

        /// Whether a server answered `checkServer`.
        #[qsignal]
        #[cxx_name = "serverChecked"]
        fn server_checked(self: Pin<&mut Session>, origin: QString, answers: bool);

        #[qsignal]
        #[cxx_name = "shareLinkMade"]
        fn share_link_made(self: Pin<&mut Session>, id: QString, url: QString, ended: bool);

        /// A card's program answered (`cardStart`): `replies` is a JSON array of its replies (a tree, an error, an effect
        /// it asks for, idle).
        #[qsignal]
        #[cxx_name = "cardReplied"]
        fn card_replied(self: Pin<&mut Session>, id: QString, replies: QString);

        /// The diagram of `source`, asked for by this session (`diagram`), is drawn, or could not be.
        #[qsignal]
        #[cxx_name = "diagramDrawn"]
        fn diagram_drawn(self: Pin<&mut Session>, source: QString);

        /// A picture of `folder` that a text shows (`showPicture`), as the folder has it now: JSON `{url, width, height}`, or
        /// `{why}` it is not shown.
        #[qsignal]
        #[cxx_name = "textPicture"]
        fn text_picture(self: Pin<&mut Session>, folder: QString, path: QString, picture: QString);

        /// A directory of `folder` listed (`A1.workspaceFiles.list`): `result` its listing as JSON, or empty with the
        /// failure's `code` and `message`; `path` empty for the folder itself, `matching` the name found by, if any.
        #[qsignal]
        #[cxx_name = "filesListed"]
        fn files_listed(
            self: Pin<&mut Session>,
            folder: QString,
            path: QString,
            matching: QString,
            result: QString,
            code: QString,
            message: QString,
        );

        /// `folder`'s git state (`A1.gitState.read`) as JSON; empty when it could not be read.
        #[qsignal]
        #[cxx_name = "gitRead"]
        fn git_read(self: Pin<&mut Session>, folder: QString, state: QString);

        /// A file of the followed folder was created, modified or deleted (`change`).
        #[qsignal]
        #[cxx_name = "fileChanged"]
        fn file_changed(self: Pin<&mut Session>, folder: QString, path: QString, change: QString);

        /// A change made in the Files panel ended: `action` (mkdir, newfile, move, trash, restore, download, upload) on
        /// `path` of `folder`, with `detail` (move: where to; trash: the trash id; upload: its id), or the failure's
        /// `code` and `message`.
        #[qsignal]
        #[cxx_name = "filesActed"]
        fn files_acted(
            self: Pin<&mut Session>,
            action: QString,
            folder: QString,
            path: QString,
            detail: QString,
            code: QString,
            message: QString,
        );

        /// An upload sent `sent` of its `total` bytes.
        #[qsignal]
        #[cxx_name = "uploadSent"]
        fn upload_sent(self: Pin<&mut Session>, id: i32, sent: f64, total: f64);

        /// A download has `got` of its `total` bytes on this computer.
        #[qsignal]
        #[cxx_name = "downloadGot"]
        fn download_got(self: Pin<&mut Session>, id: i32, got: f64, total: f64);

        /// The app's log reached the server, which keeps it as `file_name` beside its own log; or `problem` says why not.
        #[qsignal]
        #[cxx_name = "appLogSent"]
        fn app_log_sent(self: Pin<&mut Session>, file_name: QString, problem: QString);

        /// A call of `portCall` ended: `answer` is the port's result as JSON, or why it failed.
        #[qsignal]
        #[cxx_name = "portAnswered"]
        fn port_answered(self: Pin<&mut Session>, tag: QString, failed: bool, answer: QString);

        /// The box belongs to another chat now (the person opened one, or a new chat): it empties, and the chat's kept
        /// text comes as `draftLoaded`.
        #[qsignal]
        #[cxx_name = "chatSwitched"]
        fn chat_switched(self: Pin<&mut Session>);

        /// The chat's kept text (this computer's copy, else the server's): the box takes it while it is still empty.
        #[qsignal]
        #[cxx_name = "draftLoaded"]
        fn draft_loaded(self: Pin<&mut Session>, text: QString);

        /// Another window or device saved, sent or cleared the chat's text: the box takes `next` while it still holds
        /// `before`.
        #[qsignal]
        #[cxx_name = "draftFollowed"]
        fn draft_followed(self: Pin<&mut Session>, before: QString, next: QString);

        /// The box holds `text` now: kept on this computer at once, on the server once typing pauses.
        #[qinvokable]
        #[cxx_name = "draftChanged"]
        fn draft_changed(self: Pin<&mut Session>, text: &QString);

        /// Edits one of your messages (its entry id): omp goes on from before it, and its text comes back to the box
        /// (`restored`).
        #[qinvokable]
        fn edit(self: Pin<&mut Session>, entry_id: &QString);

        /// Reads omp's models, its recent ones and the menu's stars and hidden models for the model menu.
        #[qinvokable]
        #[cxx_name = "openModelMenu"]
        fn open_model_menu(self: Pin<&mut Session>);

        /// Shows the models whose name or `provider/id` has every word of `query`.
        #[qinvokable]
        #[cxx_name = "findModels"]
        fn find_models(self: Pin<&mut Session>, query: &QString);

        /// Switches the open chat to a model.
        #[qinvokable]
        #[cxx_name = "chooseModel"]
        fn choose_model(self: Pin<&mut Session>, provider: &QString, id: &QString);

        /// The name omp gives a model of `provider` ("" for any), as the model menu has it; empty when it is not known here.
        #[qinvokable]
        #[cxx_name = "modelName"]
        fn model_name(self: &Session, provider: &QString, id: &QString) -> QString;

        /// Stars or unstars a model (`provider/id`), on the server for every device.
        #[qinvokable]
        #[cxx_name = "starModel"]
        fn star_model(self: Pin<&mut Session>, key: &QString);

        /// Hides or shows a model in the menu, on the server for every device.
        #[qinvokable]
        #[cxx_name = "hideModel"]
        fn hide_model(self: Pin<&mut Session>, key: &QString);

        /// Folds or unfolds a section of the chat list (kept on this computer).
        #[qinvokable]
        #[cxx_name = "foldSection"]
        fn fold_section(self: Pin<&mut Session>, label: &QString);

        /// Unfolds or folds a chat's helpers in the list (kept on this computer).
        #[qinvokable]
        #[cxx_name = "foldHelpers"]
        fn fold_helpers(self: Pin<&mut Session>, chat: &QString);

        /// Follows the helpers of these chats (a JSON list of ids) and of no others: `helpersTold` says them.
        #[qinvokable]
        #[cxx_name = "followHelpers"]
        fn follow_helpers(self: &Session, chats: &QString);

        /// Reads all of the open chat's helpers that ended, of which only the newest are read as it opens.
        #[qinvokable]
        #[cxx_name = "readAllAgents"]
        fn read_all_agents(self: &Session);

        /// Pins or unpins a chat (omp's pins, shared with every device and omp's terminal).
        #[qinvokable]
        #[cxx_name = "setPinned"]
        fn set_pinned(self: Pin<&mut Session>, id: &QString, pinned: bool);

        /// Renames a chat, open or not; the list then shows the title omp saved.
        #[qinvokable]
        #[cxx_name = "renameChat"]
        fn rename_chat(self: Pin<&mut Session>, id: &QString, name: &QString);

        /// Ends a running chat's process on the server (the window asks first unless it is idle).
        #[qinvokable]
        #[cxx_name = "stopRunning"]
        fn stop_running(self: Pin<&mut Session>, id: &QString);

        /// Deletes a chat and its files (the window asks first).
        #[qinvokable]
        #[cxx_name = "deleteChat"]
        fn delete_chat(self: Pin<&mut Session>, id: &QString);

        /// Adds an item named after a chat to the dashboard's to-do list, linked to that chat.
        #[qinvokable]
        #[cxx_name = "addTodo"]
        fn add_todo(self: Pin<&mut Session>, id: &QString, title: &QString);

        /// What a list action did, in the web's words: a problem ("Could not delete it: …") or a notice.
        #[qsignal]
        #[cxx_name = "listSaid"]
        fn list_said(self: Pin<&mut Session>, text: QString, problem: bool);

        /// Opens a file of a chat's folder in the viewer (`viewedFile`), read over the app's connection.
        #[qinvokable]
        #[cxx_name = "openFile"]
        fn open_file(self: Pin<&mut Session>, folder: &QString, path: &QString);

        /// A picture of the chat's folder that a text shows, as it was shown last: JSON `{url, width, height}`, "" when it
        /// is not here. Whether the folder still has it, or what it is, comes as `textPicture`.
        #[qinvokable]
        #[cxx_name = "showPicture"]
        fn show_picture(self: Pin<&mut Session>, folder: &QString, path: &QString) -> QString;

        /// The files of `folder` (a JSON array of paths) that a text on the screen links to: small ones are loaded once
        /// nothing else is asked for, so that one opens at once when it is clicked; not `wanted` any more, they are let go.
        #[qinvokable]
        #[cxx_name = "filesAhead"]
        fn files_ahead(self: Pin<&mut Session>, folder: &QString, paths: &QString, wanted: bool);

        /// Closes the viewer.
        #[qinvokable]
        #[cxx_name = "closeFile"]
        fn close_file(self: Pin<&mut Session>);

        /// Saves the viewed file on this computer (whole, up to 100 MiB) and opens it with the system's app
        /// (`openExternally`).
        #[qinvokable]
        #[cxx_name = "openFileWithSystem"]
        fn open_file_with_system(self: Pin<&mut Session>);

        /// A file saved on this computer, for the system's app to open (a `file://` address).
        #[qsignal]
        #[cxx_name = "openExternally"]
        fn open_externally(self: Pin<&mut Session>, url: QString);

        /// Code's colours (`omp_core::highlight`): `[[colour, text], …]` as JSON, the colour a `syn-*` name or "" for
        /// the text's own; empty when the language is not known.
        #[qinvokable]
        #[cxx_name = "highlightCode"]
        fn highlight_code(self: &Session, code: &QString, language: &QString) -> QString;

        /// The colour links in Markdown text are drawn in (the theme's accent): Qt's Markdown importer takes it from
        /// the application palette (`src/palette.rs`).
        #[qinvokable]
        #[cxx_name = "setLinkColour"]
        fn set_link_colour(self: &Session, colour: &QString);

        /// Holds every agent of the chat at its next step, as omp's `/pause`.
        #[qinvokable]
        #[cxx_name = "pauseChat"]
        fn pause_chat(self: Pin<&mut Session>);

        /// Releases the pause: held agents go on, and queued messages send.
        #[qinvokable]
        #[cxx_name = "resumeChat"]
        fn resume_chat(self: Pin<&mut Session>);

        /// "Don't continue": the app leaves this chat stopped after its usage limit.
        #[qinvokable]
        #[cxx_name = "cancelContinue"]
        fn cancel_continue(self: Pin<&mut Session>);

        /// A notice's ×: its row goes.
        #[qinvokable]
        #[cxx_name = "dismissNotice"]
        fn dismiss_notice(self: Pin<&mut Session>, id: i64);

        /// The toast's time is up.
        #[qinvokable]
        #[cxx_name = "dismissToast"]
        fn dismiss_toast(self: Pin<&mut Session>, id: i64);

        /// The goal's Pause, Resume or Drop (`op`: "pause", "resume", "drop").
        #[qinvokable]
        #[cxx_name = "goalOp"]
        fn goal_op(self: Pin<&mut Session>, op: &QString);

        /// Sets the chat's goal: its objective, and a token budget when `budget` is above 0.
        #[qinvokable]
        #[cxx_name = "createGoal"]
        fn create_goal(self: Pin<&mut Session>, objective: &QString, budget: i64);
        /// Reads a proposed plan (`get_plan`) into the review card.
        #[qinvokable]
        #[cxx_name = "readPlan"]
        fn read_plan(self: Pin<&mut Session>, path: &QString);

        /// Approves omp's plan (`approve_plan`) or keeps planning by clearing the review card.
        #[qinvokable]
        #[cxx_name = "approvePlan"]
        fn approve_plan(self: Pin<&mut Session>, path: &QString, title: &QString);

        #[qinvokable]
        #[cxx_name = "clearProposal"]
        fn clear_proposal(self: Pin<&mut Session>);

        /// Switches to the next or previous role model, as Ctrl+P and Shift+Ctrl+P do.
        #[qinvokable]
        #[cxx_name = "cycleRole"]
        fn cycle_role(self: Pin<&mut Session>, direction: &QString);

        /// Reads the open chat's background jobs into `chatJobs` (omp emits no event for a job: the panel asks again
        /// every second while it shows); on a server with the status hub, follows them instead until `stopJobs`.
        #[qinvokable]
        #[cxx_name = "readJobs"]
        fn read_jobs(self: Pin<&mut Session>);

        /// Stops following the chat's jobs (the Jobs panel closed).
        #[qinvokable]
        #[cxx_name = "stopJobs"]
        fn stop_jobs(self: Pin<&mut Session>);

        /// Reads one job's command, output and exit code into `jobDetail`; an empty id clears it.
        #[qinvokable]
        #[cxx_name = "inspectJob"]
        fn inspect_job(self: Pin<&mut Session>, id: &QString);

        /// Cancels one of the chat's running jobs, then reads the jobs again.
        #[qinvokable]
        #[cxx_name = "cancelJob"]
        fn cancel_job(self: Pin<&mut Session>, id: &QString);

        /// Pause all chats (`paused`) or Resume all: every chat the server runs.
        #[qinvokable]
        #[cxx_name = "pauseAll"]
        fn pause_all(self: Pin<&mut Session>, paused: bool);

        /// Reads the open chat's numbers (omp's `/session` figures and the last reply's speed) into `chatUsage`; on a
        /// server with the status hub, follows them instead until `stopUsage`.
        #[qinvokable]
        #[cxx_name = "readUsage"]
        fn read_usage(self: Pin<&mut Session>);

        /// Stops following the chat's numbers (the Usage panel closed).
        #[qinvokable]
        #[cxx_name = "stopUsage"]
        fn stop_usage(self: Pin<&mut Session>);

        /// Reads a chat's whole history from omp's statistics (its session file) into `wholeChat`.
        #[qinvokable]
        #[cxx_name = "readWholeChat"]
        fn read_whole_chat(self: Pin<&mut Session>, file: &QString);

        /// The open chat's file on the server; empty before omp wrote it.
        #[qinvokable]
        #[cxx_name = "chatFile"]
        fn chat_file(self: &Session) -> QString;

        /// Reads the chat's part of its provider's window and its budget into `usageParts`.
        #[qinvokable]
        #[cxx_name = "readUsageParts"]
        fn read_usage_parts(self: Pin<&mut Session>);

        /// Marks the chat to pause at this percent of its provider's 5-hour window; below 1 removes the mark.
        #[qinvokable]
        #[cxx_name = "setUsagePause"]
        fn set_usage_pause(self: Pin<&mut Session>, percent: i32);

        /// Gives the chat its own budget, a percent of its provider's 5-hour window; below 1 removes it.
        #[qinvokable]
        #[cxx_name = "setUsageBudget"]
        fn set_usage_budget(self: Pin<&mut Session>, percent: i32);

        /// Pauses (`paused`) or continues every running chat on a provider; what it came to in `usageSaid`.
        #[qinvokable]
        #[cxx_name = "pauseProvider"]
        fn pause_provider(self: Pin<&mut Session>, provider: &QString, paused: bool);

        /// Reads the chat's side questions again, as omp keeps them (omp's terminal may have asked some).
        #[qinvokable]
        #[cxx_name = "readBtw"]
        fn read_btw(self: Pin<&mut Session>);

        /// Asks a side question about the chat, or a follow-up in topic `recordId` (empty for a new topic); how it went
        /// comes as `btwAsked`.
        #[qinvokable]
        #[cxx_name = "askBtw"]
        fn ask_btw(self: Pin<&mut Session>, question: &QString, record_id: &QString);

        /// Stops the side question of topic `recordId` while it answers.
        #[qinvokable]
        #[cxx_name = "cancelBtw"]
        fn cancel_btw(self: Pin<&mut Session>, record_id: &QString);

        /// The Questions panel shows topic `recordId`.
        #[qinvokable]
        #[cxx_name = "selectBtw"]
        fn select_btw(self: Pin<&mut Session>, record_id: &QString);

        /// The Questions panel shows the chat's side questions now, or no longer does.
        #[qinvokable]
        #[cxx_name = "setBtwShown"]
        fn set_btw_shown(self: Pin<&mut Session>, shown: bool);

        /// Reads the services and shares into `shares`.
        #[qinvokable]
        #[cxx_name = "readShares"]
        fn read_shares(self: Pin<&mut Session>);

        /// The Ports panel shows, or no longer does: while it shows, each change of the shares reads them again.
        #[qinvokable]
        #[cxx_name = "setSharesShown"]
        fn set_shares_shown(self: Pin<&mut Session>, shown: bool);

        /// Makes a share's one-time address for this device; it comes as `shareLinkMade`.
        #[qinvokable]
        #[cxx_name = "makeShareLink"]
        fn make_share_link(self: Pin<&mut Session>, id: &QString);

        /// Shares the folder of an HTML file of `folder` as a page, so it opens with its styles, scripts and pictures;
        /// the shares are read again into `shares` once it is (`sharesSaid` says how it went).
        #[qinvokable]
        #[cxx_name = "sharePage"]
        fn share_page(self: Pin<&mut Session>, folder: &QString, path: &QString);

        /// Lists a directory of `folder` (`path` empty for the folder itself), with ignored entries or not, and only the
        /// names holding `matching` when it is not empty; the listing comes as `filesListed`.
        #[qinvokable]
        #[cxx_name = "listFiles"]
        fn list_files(self: Pin<&mut Session>, folder: &QString, path: &QString, show_ignored: bool, matching: &QString);

        /// Reads `folder`'s git state; it comes as `gitRead`.
        #[qinvokable]
        #[cxx_name = "readGit"]
        fn read_git(self: Pin<&mut Session>, folder: &QString);

        /// Has the server watch these paths of `folder` (a JSON list; `""` is the folder itself), in place of any before.
        #[qinvokable]
        #[cxx_name = "watchFiles"]
        fn watch_files(self: Pin<&mut Session>, folder: &QString, paths: &QString);

        /// Follows `folder`'s file changes (`fileChanged`), in place of the folder followed before; empty stops. The file
        /// open in the viewer is followed by itself.
        #[qinvokable]
        #[cxx_name = "followFiles"]
        fn follow_files(self: Pin<&mut Session>, folder: &QString);

        /// The link is a new one: what was followed on the last is followed on it.
        #[qinvokable]
        #[cxx_name = "followFilesAgain"]
        fn follow_files_again(self: Pin<&mut Session>);

        /// The answers half given to omp's questions, and keeps them on this computer (JSON, `asks.mjs`).
        #[qinvokable]
        #[cxx_name = "keptAnswers"]
        fn kept_answers(self: &Session) -> QString;
        #[qinvokable]
        #[cxx_name = "keepAnswers"]
        fn keep_answers(self: &Session, answers: &QString);

        /// The directories of `folder` expanded last time (a JSON list), kept on this computer.
        #[qinvokable]
        #[cxx_name = "keptExpanded"]
        fn kept_expanded(self: &Session, folder: &QString) -> QString;

        /// Keeps `folder`'s expanded directories (a JSON list) on this computer.
        #[qinvokable]
        #[cxx_name = "keepExpanded"]
        fn keep_expanded(self: &Session, folder: &QString, directories: &QString);

        /// The Files preview's height kept on this computer; 0 before the first drag.
        #[qinvokable]
        #[cxx_name = "keptPreviewHeight"]
        fn kept_preview_height(self: &Session) -> i32;

        /// Whether the table on the screen was last shown as its source, and keeping that.
        #[qinvokable]
        #[cxx_name = "keptAsSource"]
        fn kept_as_source(self: &Session, folder: &QString, path: &QString) -> bool;
        #[qinvokable]
        #[cxx_name = "keepAsSource"]
        fn keep_as_source(self: &Session, folder: &QString, path: &QString, source: bool);

        /// Keeps the Files preview's height on this computer.
        #[qinvokable]
        #[cxx_name = "keepPreviewHeight"]
        fn keep_preview_height(self: &Session, height: i32);

        /// The window's zoom kept on this computer; 0 before the first change.
        #[qinvokable]
        #[cxx_name = "keptZoom"]
        fn kept_zoom(self: &Session) -> f64;

        /// Keeps the window's zoom on this computer.
        #[qinvokable]
        #[cxx_name = "keepZoom"]
        fn keep_zoom(self: &Session, level: f64);

        /// Marks what the window is doing now (`thread-update`, …), named in the next `stall` line if it stalls.
        #[qinvokable]
        #[cxx_name = "noteActivity"]
        fn note_activity(self: &Session, kind: &QString);

        /// One of Workbench's boxes shows (its key: `reply:<thread>` and the like), as a chat's box does: it gets its kept
        /// text (`boxLoaded`), follows the server's copy (`boxFollowed`) until `leaveBox`, and says what it holds.
        #[qinvokable]
        #[cxx_name = "followBox"]
        fn follow_box(self: Pin<&mut Session>, key: &QString);
        #[qinvokable]
        #[cxx_name = "leaveBox"]
        fn leave_box(self: &Session, key: &QString);
        #[qinvokable]
        #[cxx_name = "boxChanged"]
        fn box_changed(self: Pin<&mut Session>, key: &QString, text: &QString);
        /// The text kept here for a box that does not show.
        #[qinvokable]
        #[cxx_name = "keptBox"]
        fn kept_box(self: &Session, key: &QString) -> QString;
        /// What only this computer keeps of a box, empty for nothing: one that writes to a chat's helper.
        #[qinvokable]
        #[cxx_name = "keptHere"]
        fn kept_here(self: &Session, key: &QString) -> QString;
        #[qinvokable]
        #[cxx_name = "keepHere"]
        fn keep_here(self: &Session, key: &QString, text: &QString);
        #[qsignal]
        #[cxx_name = "boxLoaded"]
        fn box_loaded(self: Pin<&mut Session>, key: QString, text: QString);
        #[qsignal]
        #[cxx_name = "boxFollowed"]
        fn box_followed(self: Pin<&mut Session>, key: QString, before: QString, next: QString);

        /// Something the person saw waiting, and for how long (`WaitProbe.qml`): the app's log, and the server's
        /// (`tell_moments`).
        #[qinvokable]
        #[cxx_name = "noteWait"]
        fn note_wait(self: &Session, name: &QString, ms: f64, screen: &QString);

        /// Something that moved by itself under the person's eyes, and how far; not what their own press moved.
        #[qinvokable]
        #[cxx_name = "noteJump"]
        fn note_jump(self: &Session, name: &QString, px: f64, screen: &QString);

        /// A column's width kept on this computer (`list`, `panel`, `file`); 0 when it has the layout's own.
        #[qinvokable]
        #[cxx_name = "keptWidth"]
        fn kept_width(self: &Session, column: &QString) -> f64;

        /// Keeps a column's width on this computer; 0 or less forgets it (the layout's own again).
        #[qinvokable]
        #[cxx_name = "keepWidth"]
        fn keep_width(self: &Session, column: &QString, px: f64);
        /// Whether this tour has been completed on this computer.
        #[qinvokable]
        #[cxx_name = "tourDone"]
        fn tour_done(self: &Session, id: &QString) -> bool;

        /// The person set the app up anew on the server's computer: what it checks their words with now is known here.
        #[qinvokable]
        #[cxx_name = "takeMark"]
        fn take_mark(self: Pin<&mut Session>);

        /// Keeps a completed tour on this computer.
        #[qinvokable]
        #[cxx_name = "keepTourDone"]
        fn keep_tour_done(self: &Session, id: &QString);
        /// Whether this tour was offered on this computer.
        #[qinvokable]
        #[cxx_name = "tourOffered"]
        fn tour_offered(self: &Session, id: &QString) -> bool;

        /// Records that this tour was offered on this computer.
        #[qinvokable]
        #[cxx_name = "keepTourOffered"]
        fn keep_tour_offered(self: &Session, id: &QString);
        /// The previous omp setup record on this computer, as JSON or empty.
        #[qinvokable]
        #[cxx_name = "setupRecord"]
        fn setup_record(self: &Session) -> QString;

        /// Keeps an omp setup record on this computer.
        #[qinvokable]
        #[cxx_name = "keepSetupRecord"]
        fn keep_setup_record(self: &Session, value: &QString);

        /// Forgets the setup record after undo.
        #[qinvokable]
        #[cxx_name = "clearSetupRecord"]
        fn clear_setup_record(self: &Session);

        /// The warnings of a sign-in's end put off on this computer (JSON, by provider).
        #[qinvokable]
        #[cxx_name = "signInsPutOff"]
        fn sign_ins_put_off(self: &Session) -> QString;

        #[qinvokable]
        #[cxx_name = "keepSignInsPutOff"]
        fn keep_sign_ins_put_off(self: &Session, value: &QString);

        /// Sends the end of the app's own log to the server, which keeps it beside its log (`A0.app.reportClientLog`);
        /// it ends as `appLogSent`.
        #[qinvokable]
        #[cxx_name = "sendAppLog"]
        fn send_app_log(self: Pin<&mut Session>);

        /// Voice input: a fresh writable WAV path, its bytes as base64 after MediaRecorder stops, and cleanup.
        #[qinvokable]
        #[cxx_name = "voiceFileUrl"]
        fn voice_file_url(self: &Session) -> QString;
        #[qinvokable]
        #[cxx_name = "voiceFileBase64"]
        fn voice_file_base64(self: &Session, path: &QString) -> QString;
        #[qinvokable]
        #[cxx_name = "removeVoiceFile"]
        fn remove_voice_file(self: &Session, path: &QString);
        #[qinvokable]
        #[cxx_name = "writeVoiceFileBase64"]
        fn write_voice_file_base64(self: &Session, path: &QString, data: &QString, append: bool) -> bool;

        /// Keeps what of the recordings the server has not got yet (JSON; `null` for nothing), for the next start.
        #[qinvokable]
        #[cxx_name = "keepVoice"]
        fn keep_voice(self: &Session, unsent: &QString);

        /// What was kept so for this server; empty for nothing.
        #[qinvokable]
        #[cxx_name = "keptVoice"]
        fn kept_voice(self: &Session) -> QString;
        #[qinvokable]
        #[cxx_name = "copyText"]
        fn copy_text(self: &Session, text: &QString);
        /// Calls one method of one of the server's ports (`A0.…`, `A1.…`) with `args` as JSON, for a page of Settings
        /// (omp's saved secrets, its MCP servers); it ends as `portAnswered` with `tag`.
        #[qinvokable]
        #[cxx_name = "portCall"]
        fn port_call(self: Pin<&mut Session>, tag: &QString, port: &QString, method: &QString, args: &QString);

        /// As `portCall`, for the chat open in the window: its `threadId` goes in `args` (omp's MCP commands run in a
        /// chat); without an open chat it fails at once.
        #[qinvokable]
        #[cxx_name = "chatPortCall"]
        fn chat_port_call(self: Pin<&mut Session>, tag: &QString, port: &QString, method: &QString, args: &QString);

        /// What the server answered last to a page's question (JSON), kept on this computer: shown while it is asked
        /// again. Empty when it was never asked here, or is not one of those kept (`answers.rs`).
        #[qinvokable]
        #[cxx_name = "keptAnswer"]
        fn kept_answer(self: &Session, port: &QString, method: &QString, args: &QString, for_chat: bool) -> QString;


        /// omp's settings as the app lists them (`data/omp-settings.json`, built in; the web app's list, which
        /// `tools/settings.test.ts` holds it to): `{omp, tabs, settings}`.
        #[qinvokable]
        #[cxx_name = "ompSettings"]
        fn omp_settings(self: &Session) -> QString;

        /// Reads omp's settings for every folder (`folder` empty) or for one folder's own file into `config`, and keeps
        /// them current as they change, until `stopConfig` or another scope.
        #[qinvokable]
        #[cxx_name = "followConfig"]
        fn follow_config(self: Pin<&mut Session>, folder: &QString);

        /// The Settings page closed: its settings are no longer followed.
        #[qinvokable]
        #[cxx_name = "stopConfig"]
        fn stop_config(self: Pin<&mut Session>);

        /// Writes a setting to the followed scope's file: `write` is the value's JSON (`{secret: false, value}` or a
        /// secret's `{secret: true, action, value?}`), or "unset" to take it out of the file. A file changed first is
        /// read again and written once more; a failure comes to `configSaid`.
        #[qinvokable]
        #[cxx_name = "writeConfig"]
        fn write_config(self: Pin<&mut Session>, key: &QString, write: &QString);

        /// One of omp's requests to the open chat's host (`get_login_providers`, `login`, `cancel_sign_in`,
        /// `get_provider_accounts`, `logout_account`, …) with its params as JSON; it ends as `hostAnswered(tag, …)`.
        /// With no chat open it fails at once.
        #[qinvokable]
        #[cxx_name = "hostRequest"]
        fn host_request(self: Pin<&mut Session>, tag: &QString, method: &QString, params: &QString);

        /// The sign-in ended (signed in, refused or failed): its page leaves the chat's status (`signIn`).
        #[qinvokable]
        #[cxx_name = "clearSignIn"]
        fn clear_sign_in(self: Pin<&mut Session>);

        /// Signed in again to the provider rows of the chat call by `name`: its notices go, and the toast says so.
        #[qinvokable]
        #[cxx_name = "signedIn"]
        fn signed_in(self: Pin<&mut Session>, name: &QString);

        /// Makes a folder at `path` of `folder`; it ends as `filesActed("mkdir")`.
        #[qinvokable]
        #[cxx_name = "makeDirectory"]
        fn make_directory(self: Pin<&mut Session>, folder: &QString, path: &QString);

        /// Makes an empty file at `path` of `folder`, never over one there; it ends as `filesActed("newfile")`.
        #[qinvokable]
        #[cxx_name = "makeFile"]
        fn make_file(self: Pin<&mut Session>, folder: &QString, path: &QString);

        /// Moves (renames) `from` to `to` in `folder`; it ends as `filesActed("move")`.
        #[qinvokable]
        #[cxx_name = "moveFile"]
        fn move_file(self: Pin<&mut Session>, folder: &QString, from: &QString, to: &QString);

        /// Puts `path` of `folder` in the trash; it ends as `filesActed("trash")` with the trash id for Undo.
        #[qinvokable]
        #[cxx_name = "trashFile"]
        fn trash_file(self: Pin<&mut Session>, folder: &QString, path: &QString);

        /// Puts a trashed file back; it ends as `filesActed("restore")`.
        #[qinvokable]
        #[cxx_name = "restoreFile"]
        fn restore_file(self: Pin<&mut Session>, trash_id: &QString);

        /// Saves `path` of `folder` to `dest` on this computer, streamed from the server's download link (in pieces from a
        /// server older than links). Its id, for `downloadGot`, `cancelTransfer` and the `filesActed("download")` it
        /// ends with.
        #[qinvokable]
        #[cxx_name = "downloadFile"]
        fn download_file(self: Pin<&mut Session>, folder: &QString, path: &QString, dest: &QString) -> i32;

        /// Opens a file a sent message names (its chip) in the viewer: it is in the own folder (`local://`) of `chat`, which
        /// need not be open here, or ("") of the chat open here, whose omp names it.
        #[qinvokable]
        #[cxx_name = "openSent"]
        fn open_sent(self: Pin<&mut Session>, chat: &QString, name: &QString);

        /// A search of the chat list starts (`on`: the chats past its first page are read, page by page, and the ones
        /// whose title matches show) or ends (they are let go).
        #[qinvokable]
        #[cxx_name = "searchOlderChats"]
        fn search_older_chats(self: Pin<&mut Session>, on: bool);

        /// Reads the open chat's name from its file (`readSessionRow`): `chatNamed` with it. For a window whose chat the
        /// list has not read (older than its first page), which said "New chat" (live test, round 19). False while the
        /// chat has no file to read yet.
        #[qinvokable]
        #[cxx_name = "nameOpenChat"]
        fn name_open_chat(self: Pin<&mut Session>) -> bool;

        /// Uploads the file at `local` on this computer to `path` of `folder`: over one there with `overwrite`, else
        /// never. Its id, for `uploadSent`, `cancelTransfer` and the `filesActed("upload")` it ends with.
        #[qinvokable]
        #[cxx_name = "uploadFile"]
        fn upload_file(self: Pin<&mut Session>, folder: &QString, path: &QString, local: &QString, overwrite: bool) -> i32;

        /// Stops an upload or a download before its next piece; an upload writes nothing, a download leaves no file.
        #[qinvokable]
        #[cxx_name = "cancelTransfer"]
        fn cancel_transfer(self: &Session, id: i32);

        /// The size of the file at `local` on this computer; -1 when it cannot be read.
        #[qinvokable]
        #[cxx_name = "localSize"]
        fn local_size(self: &Session, local: &QString) -> f64;

        /// This computer's time zone by name (`Asia/Shanghai`), "" when the system does not say: whose days what is
        /// counted by day is counted in.
        #[qinvokable]
        #[cxx_name = "timeZone"]
        fn time_zone(self: &Session) -> QString;

        /// How many minutes the clock of a named zone is ahead of UTC now; NaN for one not known here.
        #[qinvokable]
        #[cxx_name = "zoneMinutes"]
        fn zone_minutes(self: &Session, zone: &QString) -> f64;

        /// The home folder on this computer as a `file://` address: where the file dialogs start.
        #[qinvokable]
        #[cxx_name = "homeFolder"]
        fn home_folder(self: &Session) -> QString;

        /// An equation of a reply typeset as the web's KaTeX does (`omp_core::math`): JSON `{url, width, height,
        /// baseline}` (an SVG `data:` address, pixels), or "" when the LaTeX does not parse. `x_height` is the text's
        /// x-height for an equation set inside a line (0 for one that stands alone).
        #[qinvokable]
        #[cxx_name = "equation"]
        fn equation(self: &Session, tex: &QString, display: bool, color: &QString, px: f64, x_height: f64) -> QString;

        /// A Mermaid diagram of a reply drawn in the theme's colours (`omp_core::diagram`): JSON `{url, width, height}`
        /// (an SVG `data:` address, pixels), or "" when it does not parse, or `{"drawing":true}` until it is drawn, off the
        /// window's thread (`diagramDrawn`). `colors` is JSON `{dark, background, surface, text, muted, border, font}`.
        #[qinvokable]
        #[cxx_name = "diagram"]
        fn diagram(self: &Session, source: &QString, colors: &QString) -> QString;

        /// An SVG (a reply's own figure, the chart under a table) as an image: JSON `{url, width, height}`, or "" when
        /// it has no size of its own.
        #[qinvokable]
        #[cxx_name = "svgImage"]
        fn svg_image(self: &Session, svg: &QString) -> QString;

        /// Starts a card's program in a sandbox of its own (`omp_core::cards`): `program` its body as one function
        /// (`cardProgram`), `names` the JSON array of the names it may use (`cardNames`). Answers the card's id; its
        /// replies come as `cardReplied`.
        #[qinvokable]
        #[cxx_name = "cardStart"]
        fn card_start(self: Pin<&mut Session>, program: &QString, names: &QString) -> QString;

        /// The reader's gesture on a card: its function `handle` called with `args` (a JSON array).
        #[qinvokable]
        #[cxx_name = "cardCall"]
        fn card_call(self: &Session, id: &QString, handle: i32, args: &QString);

        /// A card no longer on screen: its program ends.
        #[qinvokable]
        #[cxx_name = "cardStop"]
        fn card_stop(self: &Session, id: &QString);

        /// Writes `text` into this computer's Downloads folder as `name`, or the first `name (n).ext` free there (a
        /// download the server made, such as the debug log). Answers JSON `{path}` (where it went) or `{error}`.
        #[qinvokable]
        #[cxx_name = "chooseLookScope"]
        /// Shows every device's look (`global`, the server's) or this computer's own (`device`: the one kept before,
        /// else the look shown now), and keeps the choice on this computer.
        fn choose_look_scope(self: Pin<&mut Session>, scope: &QString);

        /// Changes the look shown (JSON, the whole look): this computer's own while it keeps one, else every device's,
        /// written to the server against the revision read (read again and written once more after another device's
        /// change).
        #[qinvokable]
        #[cxx_name = "changeLook"]
        fn change_look(self: Pin<&mut Session>, look: &QString);

        /// A look changed here reached the server (""), or why the server does not take it.
        #[qsignal]
        #[cxx_name = "lookSaid"]
        fn look_said(self: Pin<&mut Session>, problem: QString);

        #[qinvokable]
        #[cxx_name = "saveDownload"]
        fn save_download(self: &Session, name: &QString, text: &QString) -> QString;

        /// A QR code of `text` (a pairing link) as JSON rows of `1` (dark) and `0`, without the quiet zone; `[]` when the
        /// text is too long for one.
        #[qinvokable]
        #[cxx_name = "qrRows"]
        fn qr_rows(self: &Session, text: &QString) -> QString;

        /// Opens a file as `openFile` does, only to look at.
        #[qinvokable]
        #[cxx_name = "openFileToRead"]
        fn open_file_to_read(self: Pin<&mut Session>, folder: &QString, path: &QString);

        /// Reads the viewed file again in place, keeping what is shown until it is read: a change on disk, or `all`
        /// (Load all for a long text).
        #[qinvokable]
        #[cxx_name = "reloadFile"]
        fn reload_file(self: Pin<&mut Session>, all: bool);

        /// The text of the table or notebook on the screen, for its source.
        #[qinvokable]
        #[cxx_name = "viewedText"]
        fn viewed_text(self: &Session) -> QString;

        /// Reads the table, JSON or notebook on the screen as `text` has it, edited here; `viewedParts` is then of that.
        #[qinvokable]
        #[cxx_name = "previewAgain"]
        fn preview_again(self: Pin<&mut Session>, text: &QString);

        /// Puts the rows of the table on the screen in the order of one column; it ends as `tableOrdered`.
        #[qinvokable]
        #[cxx_name = "orderTable"]
        fn order_table(self: Pin<&mut Session>, column: i32, down: bool);

        /// The table's rows in the order of `column`: where each stands in `viewedParts` (a JSON list), "" when it could not
        /// be made.
        #[qsignal]
        #[cxx_name = "tableOrdered"]
        fn table_ordered(self: Pin<&mut Session>, column: i32, down: bool, rows: QString);

        /// Saves `text` to `path` of `folder` against the hash it was opened with (`hash`), or as a file that must not
        /// be there (`absent`: deleted on disk meanwhile); it ends as `fileSaved`.
        #[qinvokable]
        #[cxx_name = "saveFile"]
        fn save_file(self: Pin<&mut Session>, folder: &QString, path: &QString, text: &QString, hash: &QString, absent: bool);

        /// A save ended: `outcome` saved (with the file's new `hash`), conflict, or failed (with its `message`).
        #[qsignal]
        #[cxx_name = "fileSaved"]
        fn file_saved(self: Pin<&mut Session>, folder: QString, path: QString, outcome: QString, hash: QString, message: QString);

        /// Settles a save's conflict the way chosen (compare, overwrite, copy, discard) with the person's text `mine`;
        /// it ends as `conflictSettled`.
        #[qinvokable]
        #[cxx_name = "settleConflict"]
        fn settle_conflict(self: Pin<&mut Session>, folder: &QString, path: &QString, choice: &QString, mine: &QString);

        /// A conflict settled: `outcome` overwritten (`hash` the new one), copied (`copy` its path), discarded or
        /// compare (`diskText` and `hash` the disk's, "" when the file is gone), or failed (`message`).
        #[qsignal]
        #[cxx_name = "conflictSettled"]
        fn conflict_settled(
            self: Pin<&mut Session>,
            folder: QString,
            path: QString,
            outcome: QString,
            hash: QString,
            disk_text: QString,
            copy: QString,
            message: QString,
        );

        /// Reads the hash `path` of `folder` has on disk now; it ends as `fileStatted`.
        #[qinvokable]
        #[cxx_name = "statFile"]
        fn stat_file(self: Pin<&mut Session>, folder: &QString, path: &QString);

        /// The hash a file has on disk now; "" and `gone` when it is not there.
        #[qsignal]
        #[cxx_name = "fileStatted"]
        fn file_statted(self: Pin<&mut Session>, folder: QString, path: QString, hash: QString, gone: bool);

        /// Keeps unsaved edits of `path` of `folder` on this computer, made on the file whose hash is `hash`.
        #[qinvokable]
        #[cxx_name = "keepUnsaved"]
        fn keep_unsaved(self: &Session, folder: &QString, path: &QString, text: &QString, hash: &QString);

        /// Forgets the unsaved edits kept for `path` of `folder`.
        #[qinvokable]
        #[cxx_name = "forgetUnsaved"]
        fn forget_unsaved(self: &Session, folder: &QString, path: &QString);

        /// Reads the thinking levels omp offers for the chat's model.
        #[qinvokable]
        #[cxx_name = "readThinkingLevels"]
        fn read_thinking_levels(self: Pin<&mut Session>);

        /// Sets the chat's thinking level.
        #[qinvokable]
        #[cxx_name = "chooseThinking"]
        fn choose_thinking(self: Pin<&mut Session>, level: &QString);

        /// The chat's next thinking level (Shift+Tab in the message box, as omp's).
        #[qinvokable]
        #[cxx_name = "cycleThinking"]
        fn cycle_thinking(self: Pin<&mut Session>);

        /// Reads omp's `/` commands for the open chat into `commands` (the message box's `/` menu); `ahead`: only where
        /// they were never listed in its folder.
        #[qinvokable]
        #[cxx_name = "readCommands"]
        fn read_commands(self: Pin<&mut Session>, ahead: bool);

        /// Searches the chat's folder for an `@` mention's files and folders into `foundFiles`.
        #[qinvokable]
        #[cxx_name = "searchFiles"]
        fn search_files(self: Pin<&mut Session>, query: &QString);

        /// The files a bare `@` listed last in the chat's folder (JSON), for a menu whose own answer has not come.
        #[qinvokable]
        #[cxx_name = "keptFiles"]
        fn kept_files(self: &Session) -> QString;

        /// Asks omp's extensions for their rows (a note app's pages, say) at the caret of an `@` mention; `asked` (JSON)
        /// holds the text and caret as `asked`, and comes back in `extensionRows` with its `rows`.
        #[qinvokable]
        #[cxx_name = "askExtensions"]
        fn ask_extensions(self: Pin<&mut Session>, asked: &QString);

        #[qsignal]
        #[cxx_name = "extensionRows"]
        fn extension_rows(self: Pin<&mut Session>, answer: QString);

        /// Runs a `!` command (bash) or `$` code (`python` true) in the open chat, as omp's shell prefixes; `excluded`
        /// (`!!`, `$$`) keeps it out of the model's context.
        #[qinvokable]
        #[cxx_name = "runShell"]
        fn run_shell(self: Pin<&mut Session>, python: bool, input: &QString, excluded: bool);

        /// Stops the running `!` command (omp's `abort_bash`); omp records it as cancelled.
        #[qinvokable]
        #[cxx_name = "stopShell"]
        fn stop_shell(self: Pin<&mut Session>);

        /// Shows a subagent's log in this session's transcript (a session of its own, `startLog`): its newest part first, what
        /// is written after followed while it `running`, older parts as the transcript asks. "" shows none.
        #[qinvokable]
        #[cxx_name = "followAgent"]
        fn follow_agent(self: Pin<&mut Session>, session_file: &QString, running: bool);

        /// Reads what the helper was told, from the beginning of its log (`agentLog`'s `brief`).
        #[qinvokable]
        #[cxx_name = "readBrief"]
        fn read_brief(self: &Session);

        /// Switches the chat to a role's model and level (the role as `roles` lists it, JSON).
        #[qinvokable]
        #[cxx_name = "chooseRole"]
        fn choose_role(self: Pin<&mut Session>, role: &QString);

        /// Turns omp's plan mode on or off.
        #[qinvokable]
        #[cxx_name = "setPlanMode"]
        fn set_plan_mode(self: Pin<&mut Session>, enabled: bool);

        /// Sends a page's change to the server and shows it from the press on (`presses`). `change` (JSON): `kind`, `on` and
        /// `makes`; `steps`, its calls `[port, method, args]` one after another; `last`, one made after them whatever became of
        /// them; `read`, what is read again before the press lets go; `inOrder`, that all of the kind go one after another. Its
        /// end comes as `portAnswered` with `tag`: what was read (null when that failed), else the answer, or why it was refused.
        #[qinvokable]
        fn press(self: Pin<&mut Session>, tag: &QString, change: &QString);

        /// Gives an agent a job in the person's words, with `images` as a post has them. It shows among `presses` (`kind`
        /// "jobs given", `makes` `{agent, text}`) until its page has it. Its end comes as `portAnswered` with `tag`: `{call,
        /// job, page}`, the press it was, the job's id and the page as read then (or null); one refused is `postFailed` too,
        /// and back in the box it was written in.
        #[qinvokable]
        #[cxx_name = "giveJob"]
        fn give_job(self: Pin<&mut Session>, tag: &QString, agent: &QString, text: &QString, images: &QString);

        /// Shows one Workbench thread in a place: the side `panel`, the `dashboard` or the `round` of questions (`thread`,
        /// `dashboardThread` or `roundThread` holds it once read, then keeps it current); an empty id shows none.
        #[qinvokable]
        #[cxx_name = "showThread"]
        fn show_thread(self: Pin<&mut Session>, place: &QString, id: &QString);

        /// The person's side of Workbench (`A0.threads`): `method` with `args` (JSON). The result comes back as
        /// `threadsAnswered` with `tag`, a refusal as `threadsFailed`; a thread it changed shows at once.
        #[qinvokable]
        #[cxx_name = "threadsCall"]
        fn threads_call(self: Pin<&mut Session>, tag: &QString, method: &QString, args: &QString);

        /// Posts in Workbench: `method` is `open` (a thread from the box) or `message` (one in a thread), `args` the call's
        /// (JSON). It shows at once, as on its way, and goes until the server has it (`posted`), also after a restart of
        /// the app; one that does not go is `postFailed`. Returns the id it shows under meanwhile. What a question is given
        /// (`answer`, `putAway`) goes the same way, and ends as `answerPosted`.
        #[qinvokable]
        fn post(self: Pin<&mut Session>, method: &QString, args: &QString) -> QString;

        /// The server has a post: the id it showed under, the thread it is or is in, and how long it took (ms).
        #[qsignal]
        fn posted(self: Pin<&mut Session>, id: QString, thread: QString, ms: i32);

        /// What became of what a question was given (`post`, of this run of the app or one before): its id, why the server
        /// did not take it (empty when it did), and the call's arguments (JSON).
        #[qsignal]
        #[cxx_name = "answerPosted"]
        fn answer_posted(self: Pin<&mut Session>, id: QString, problem: QString, args: QString);

        /// A post that did not go: the kept text it came from (`compose:<chat>`, `reply:<thread>`), its words, why, and its
        /// pictures (JSON, each as `attachToBox` adds one).
        #[qsignal]
        #[cxx_name = "postFailed"]
        fn post_failed(self: Pin<&mut Session>, from: QString, words: QString, why: QString, pictures: QString);

        /// A view shows closed threads (the Closed tab, a search): the list is read whole, once, and kept whole; until
        /// then it is the start list, with closed threads of long ago only by id.
        #[qinvokable]
        #[cxx_name = "needAllThreads"]
        fn need_all_threads(self: Pin<&mut Session>);

        /// A Workbench call's result (JSON), with the tag it was asked with.
        #[qsignal]
        #[cxx_name = "threadsAnswered"]
        fn threads_answered(self: Pin<&mut Session>, tag: QString, result: QString);

        /// A Workbench call the server refused, with the tag it was asked with and the reason in words.
        #[qsignal]
        #[cxx_name = "threadsFailed"]
        fn threads_failed(self: Pin<&mut Session>, tag: QString, words: QString);

        /// The chats closest in meaning to `query` (`A0.chatSearch`), into `meaning`; an empty query clears it.
        #[qinvokable]
        #[cxx_name = "searchByMeaning"]
        fn search_by_meaning(self: Pin<&mut Session>, query: &QString);

        /// Pairs with this computer's own server (started first when none runs), with no code to type.
        #[qinvokable]
        #[cxx_name = "useThisComputer"]
        fn use_this_computer(self: Pin<&mut Session>);

        /// A later launch of the app (or the first one's link): bring the window forward, and open the chat the link
        /// names (JSON `{server, chat}`; empty when the launch brought no link).
        #[qsignal]
        #[cxx_name = "activateRequested"]
        fn activate_requested(self: Pin<&mut Session>, link: QString);

        /// The open chat's turn ended with what omp notifies (`Complete`, or `Stopped with error`), its setting on.
        #[qsignal]
        #[cxx_name = "turnSettled"]
        fn turn_settled(self: Pin<&mut Session>, body: QString);

        /// Chat `thread_id`'s name as its file has it (`nameOpenChat`).
        #[qsignal]
        #[cxx_name = "chatNamed"]
        fn chat_named(self: Pin<&mut Session>, thread_id: QString, title: QString);

        /// The helpers of a chat followed for the list (`followHelpers`) as its omp says them (JSON); null: no omp runs.
        #[qsignal]
        #[cxx_name = "helpersTold"]
        fn helpers_told(self: Pin<&mut Session>, chat: QString, agents: QString);

        /// Another chat started waiting for you (`Waiting for you`) or ended its turn with what omp notifies
        /// (`Complete`), titled with its name: the window raises it while in the background.
        #[qsignal]
        #[cxx_name = "chatNotice"]
        fn chat_notice(self: Pin<&mut Session>, summary: QString, body: QString);

        /// Raises a desktop notification.
        #[qinvokable]
        fn notify(self: Pin<&mut Session>, summary: &QString, body: &QString);

        /// The side panel shown (its name on the rail), or "" once it is put away.
        #[qinvokable]
        #[cxx_name = "keepPanel"]
        fn keep_panel(self: Pin<&mut Session>, panel: &QString);

        /// The inbox's Clear: every settled row goes; the chats waiting for you stay.
        #[qinvokable]
        #[cxx_name = "clearInbox"]
        fn clear_inbox(self: Pin<&mut Session>);

        /// The window came to the front (the open chat is seen) or went to the background (its outcomes go to the inbox).
        #[qinvokable]
        #[cxx_name = "noteWindowActive"]
        fn note_window_active(self: Pin<&mut Session>, active: bool);

        /// A file lies over the open chat, or no longer does.
        #[qinvokable]
        #[cxx_name = "noteFileOver"]
        fn note_file_over(self: Pin<&mut Session>, over: bool);

        /// One event of this computer's agent (JSON, as its `watch` stream tells it; a session's output as `text`).
        #[qsignal]
        #[cxx_name = "accessEvent"]
        fn access_event(self: Pin<&mut Session>, event: QString);

        /// Something that ran on a computer of this server (JSON, `A0.deviceAccess`' `activity`).
        #[qsignal]
        #[cxx_name = "accessActivity"]
        fn access_activity(self: Pin<&mut Session>, activity: QString);

        /// An agent access call's answer (JSON) or refusal (words), with the call's tag.
        #[qsignal]
        #[cxx_name = "accessAnswered"]
        fn access_answered(self: Pin<&mut Session>, tag: QString, result: QString);
        #[qsignal]
        #[cxx_name = "accessFailed"]
        fn access_failed(self: Pin<&mut Session>, tag: QString, words: QString);

        /// Show a side panel (`access`: a click on an agent access request's notification).
        #[qsignal]
        #[cxx_name = "showPanel"]
        fn show_panel(self: Pin<&mut Session>, name: QString);

        /// One action on this computer's agent access (`here`, `setUp` {moving}, `remove`, or one the agent takes:
        /// `status`, `on`, `off`, `extend`, `sudo`, `acknowledge`, `allow-chat`, …), answered by `accessAnswered` or
        /// `accessFailed` with `tag`.
        #[qinvokable]
        #[cxx_name = "accessCall"]
        fn access_call(self: Pin<&mut Session>, tag: &QString, op: &QString, args: &QString);

        /// The tray menu's actions (`extend` 1 h, `sudo` 30 min, `off`), straight to the agent, as the Tauri tray.
        #[qinvokable]
        #[cxx_name = "accessTrayAct"]
        fn access_tray_act(self: Pin<&mut Session>, op: &QString);

        /// A call to this server's `A0.deviceAccess` (`history`, `off`, `remove`), answered as `accessCall` is.
        #[qinvokable]
        #[cxx_name = "machinesCall"]
        fn machines_call(self: Pin<&mut Session>, tag: &QString, method: &QString, args: &QString);

        /// Installs the newer release offered (`appUpdate`): Ubuntu asks the password, then the app starts again.
        #[qinvokable]
        #[cxx_name = "updateApp"]
        fn update_app(self: Pin<&mut Session>);

        /// Installs omp-app `version` on the server (`A0.app.updateApp`), which restarts with it; its job and download
        /// are followed into `serverUpdates` and `serverUpdateProgress`. A refusal comes as `updateProblem`.
        #[qinvokable]
        #[cxx_name = "updateServer"]
        fn update_server(self: Pin<&mut Session>, version: &QString);

        /// The update is installed and the new app starts in a moment: this one quits.
        #[qsignal]
        #[cxx_name = "quitRequested"]
        fn quit_requested(self: Pin<&mut Session>);

        /// Attaches files (JSON list of paths or `file://` addresses: picked, dropped or copied): pictures within the
        /// limit go with the message, any other file uploads into the chat's folder. Answers JSON `{added: [{n, width,
        /// height}], tooLarge: [{name, size}]}`: the pictures' numbers for their markers, and the files left out.
        #[qinvokable]
        #[cxx_name = "attachPaths"]
        fn attach_paths(self: Pin<&mut Session>, paths: &QString) -> QString;

        /// The copied text as a file of this computer, `pasted-text.txt`, for a box to take: its path, empty when it could
        /// not be written.
        #[qinvokable]
        #[cxx_name = "pastedTextFile"]
        fn pasted_text_file(self: &Session) -> QString;

        /// Attaches the picture copied to the clipboard as "Pasted image N.png", answered as `attachPaths`; empty when
        /// no picture was copied.
        #[qinvokable]
        #[cxx_name = "pastePicture"]
        fn paste_picture(self: Pin<&mut Session>) -> QString;

        /// What the clipboard holds for a paste of files (JSON `{uriList, text}`), its text no longer than `most` characters.
        #[qinvokable]
        #[cxx_name = "clipboardFiles"]
        fn clipboard_files(self: &Session, most: i32) -> QString;

        /// The address of a file that holds the picture of a `data:` address, for the system's viewer.
        #[qinvokable]
        #[cxx_name = "savedPicture"]
        fn saved_picture(self: &Session, url: &QString) -> QString;

        /// Files for the Workbench box `key`: those at `paths` (JSON), after the `held` pictures of `held_bytes` it has. The
        /// pictures its message takes go with it, any other file goes up into the folder of `chat`, which gets the message
        /// ("" for none: pictures only). JSON `{added, files, tooLarge, problem}`.
        #[qinvokable]
        #[cxx_name = "attachToBox"]
        fn attach_to_box(self: Pin<&mut Session>, key: &QString, chat: &QString, paths: &QString, held: i32, held_bytes: f64) -> QString;

        /// What a picture of a box weighs in its message, by what it is `kept` by: its light copy's bytes once it has one.
        #[qinvokable]
        #[cxx_name = "pictureWeight"]
        fn picture_weight(self: &Session, kept: &QString, bytes: f64) -> f64;

        /// A picture too heavy for the box `key` ("" for the chat's) was made lighter: its file is to be attached again.
        #[qsignal]
        #[cxx_name = "pictureReady"]
        fn picture_ready(self: Pin<&mut Session>, key: QString, path: QString);

        /// The picture copied to the clipboard for a Workbench box, as `attachToBox` answers; empty without one.
        #[qinvokable]
        #[cxx_name = "pasteToBox"]
        fn paste_to_box(self: Pin<&mut Session>, key: &QString, chat: &QString, held: i32, held_bytes: f64) -> QString;

        /// How far a file of a Workbench box is (JSON): `{name, progress}` on its way up, `{progress: null, folder}` once
        /// it is there, `{problem}` when it did not go.
        #[qsignal]
        #[cxx_name = "boxFile"]
        fn box_file(self: Pin<&mut Session>, id: i32, change: QString);

        /// A file taken out of a Workbench box: its way up stops, or it leaves the folder it is in.
        #[qinvokable]
        #[cxx_name = "dropBoxFile"]
        fn drop_box_file(self: &Session, id: i32, folder: &QString, name: &QString);

        /// A picture (its base64) taken out of a Workbench box: what is not up of it yet stays here.
        #[qinvokable]
        #[cxx_name = "dropBoxPicture"]
        fn drop_box_picture(self: &Session, data: &QString);

        /// Takes an attachment out of the box: its upload stops, and a file this box uploaded leaves the chat's folder.
        #[qinvokable]
        #[cxx_name = "removeAttachment"]
        fn remove_attachment(self: Pin<&mut Session>, id: i32);

        /// Sends a file of the box that did not get up once more.
        #[qinvokable]
        #[cxx_name = "sendAttachmentAgain"]
        fn send_attachment_again(self: Pin<&mut Session>, id: i32);

        /// Sends a file of a Workbench box that did not get up once more, into the folder of `chat`; `boxFile` tells of it.
        #[qinvokable]
        #[cxx_name = "sendBoxFileAgain"]
        fn send_box_file_again(self: Pin<&mut Session>, id: i32, chat: &QString, path: &QString);

        /// Keeps what a Workbench box holds beside its text (JSON `{pictures, files}`, a picture by its `kept`).
        #[qinvokable]
        #[cxx_name = "keepBoxAttachments"]
        fn keep_box_attachments(self: &Session, key: &QString, holds: &QString);

        /// What this computer kept of it, whole; empty for nothing.
        #[qinvokable]
        #[cxx_name = "keptBoxAttachments"]
        fn kept_box_attachments(self: &Session, key: &QString) -> QString;

        /// Sends `text` (markers renumbered, files paragraph written) with the box's pictures at `keep` (JSON places),
        /// as a follow-up with `follow_up`.
        #[qinvokable]
        #[cxx_name = "sendWith"]
        fn send_with(self: Pin<&mut Session>, text: &QString, keep: &QString, follow_up: bool);

        /// Holds pictures given back (JSON image blocks) and answers each one's place in the box (JSON, from 1): one the
        /// box holds already keeps its place.
        #[qinvokable]
        #[cxx_name = "holdPictures"]
        fn hold_pictures(self: Pin<&mut Session>, images: &QString) -> QString;

        /// Holds the files a message given back names (JSON `[{name, size}]`), as they are in the chat's folder.
        #[qinvokable]
        #[cxx_name = "holdFiles"]
        fn hold_files(self: Pin<&mut Session>, files: &QString);

        /// The box's text after messages came back (JSON list of their texts), with `current`, what it held.
        #[qinvokable]
        #[cxx_name = "restoredText"]
        fn restored_text(self: &Session, texts: &QString, current: &QString) -> QString;

        // Folder menu: choose where the sidebar lists chats, without closing the chat in the window.
        #[qinvokable]
        #[cxx_name = "chooseFolder"]
        fn choose_folder(self: Pin<&mut Session>, folder: &QString);
        // Browser panel subscriptions, paused while the panel or its shown page is hidden.
        #[qinvokable]
        #[cxx_name = "followBrowser"]
        fn follow_browser(self: Pin<&mut Session>, who: &QString, on: bool);

        #[qinvokable]
        #[cxx_name = "watchBrowserTab"]
        fn watch_browser_tab(self: Pin<&mut Session>, id: &QString);

        #[qinvokable]
        #[cxx_name = "unwatchBrowserTab"]
        fn unwatch_browser_tab(self: Pin<&mut Session>);
        /// Carries this computer's browser to the shown server, pairing with a code when one is needed.
        #[qinvokable]
        #[cxx_name = "relayCarry"]
        fn relay_carry(self: Pin<&mut Session>, code: &QString);

        /// Stops carrying this computer's browser and forgets the chosen server.
        #[qinvokable]
        #[cxx_name = "relayStop"]
        fn relay_stop(self: Pin<&mut Session>);

        #[qsignal]
        #[cxx_name = "browserChanged"]
        fn browser_changed(self: Pin<&mut Session>);
    }

    impl cxx_qt::Threading for Session {}
}

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use crate::runtime::runtime;
use core::pin::Pin;
use cxx_qt::{CxxQtType, Threading};
use cxx_qt_lib::{QString, QStringList};
use omp_core::again;
use omp_core::answers;
use omp_core::chat_link;
use omp_core::instance;
use omp_core::access;
use omp_core::asks::{given_back, Asks};
use omp_core::attention::{Attention, AttentionTracker};
use omp_core::inbox::{self, Inbox, InboxChat, Running};
use omp_core::notify;
use omp_core::backoff::Backoff;
use omp_core::agent_log::{self, LogRead};
use omp_core::chat::{proposal_of, ChatState, CutResult};
use omp_core::early::Early;
use omp_core::chat_hub::{ChatHub, Panel, Section, Start, PANELS};
use omp_core::chat_list::{self, title_of, ChatList};
use omp_core::client::{
    CallError, Connection, Ended, BEAT_SILENT_TOO_LONG, HISTORY_LOST, LONGEST_WELCOME_WITHIN, QUIET_BEFORE_CHECK, SILENT_KEPT_TIMES,
    SPARE_AFTER, SPARE_AGAIN_AFTER, SPARE_BEFORE_DEAD, WELCOME_WITHIN,
};
use omp_core::config::{self, ConfigView, ConfigWrite};
use omp_core::current;
use omp_core::download;
use omp_core::files;
use omp_core::save::{self, Saved};
use omp_core::text_pictures::{self, Picture, Pictures};
use omp_core::upload;
use omp_core::follow::{self, Followed, Leaf, OlderAsked};
use omp_core::outbox::{self, Outbox, Outgoing};
use omp_core::pressed::{self, Pressed};
use omp_core::previews::{Reader, UNREAD};
use omp_core::on_their_way::{Joined, OnTheirWay};
use omp_core::owed::Look;
use omp_core::times::SendLost;
use omp_core::sending::Sending;
use omp_core::services::Services;
use omp_core::unsent::{self, Unsent};
use omp_core::highlight;
use omp_core::kept;
use omp_core::models::{self, apply_preference_change, menu_sections, ChatModel, Preferences};
use omp_core::keystore::{self, SavedServer};
use omp_core::local::{self, LocalServer};
use omp_core::origin::server_origin;
use omp_core::pictures_ahead::{self, PicturesAhead};
use omp_core::pairing::{Claimed, CodeEntered, Pairing, PairingError};
use omp_core::protocol::ClientInfo;
use omp_core::recorder;
use omp_core::rows::{named_as_written, transcript};
use omp_core::open_failure::{open_failure_action, open_failure_text};
use omp_core::view::{call_results, cut_long, view_row};
use omp_core::voice;
use omp_core::threads;
use omp_core::update;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex, Weak};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[path = "attachments.rs"]
mod attachments;

#[path = "drafts.rs"]
mod drafts;

#[path = "place.rs"]
mod place;

/// What `main` hands the window: the socket later launches reach this app on, and the first launch's link.
static LAUNCH: Mutex<Option<(Option<std::os::unix::net::UnixListener>, Option<String>)>> = Mutex::new(None);

pub fn keep_launch(listener: Option<std::os::unix::net::UnixListener>, link: Option<String>) {
    *LAUNCH.lock().unwrap() = Some((listener, link));
}

/// A launch's line as the window takes it: `new-window`, the link's JSON, or empty for none.
fn launch_text(line: &str) -> String {
    if line == instance::NEW_WINDOW {
        return "new-window".to_owned();
    }
    chat_link::parse(line).map(|link| json!(link).to_string()).unwrap_or_default()
}

/// Each window's session, newest last: a later launch goes to the newest window still open.
static WINDOWS: Mutex<Vec<Qt>> = Mutex::new(Vec::new());

/// Hands a later launch to the newest window still open.
fn hand_to_window(line: &str) {
    let text = launch_text(line);
    newest_window(move |session| session.activate_requested(QString::from(text.as_str())));
}

/// Runs `act` in the newest window still open; a window that closed is dropped from the list.
pub(crate) fn newest_window(act: impl Fn(Pin<&mut qobject::Session>) + Clone + Send + 'static) {
    let mut windows = WINDOWS.lock().unwrap();
    while let Some(qt) = windows.last() {
        if qt.on_window(act.clone()).is_ok() {
            return;
        }
        windows.pop();
    }
}

/// Runs `act` in every window still open; a window that closed is dropped from the list.
pub(crate) fn each_window(act: impl Fn(Pin<&mut qobject::Session>) + Clone + Send + 'static) {
    WINDOWS.lock().unwrap().retain(|qt| qt.on_window(act.clone()).is_ok());
}

/// How often a streaming reply's rows go to the window at most.
const PUBLISH_EVERY: Duration = Duration::from_millis(50);

/// How much of a subagent's log one read takes as it opens, and for each older part (the web's `LOG_PAGE_BYTES`).
const LOG_PAGE_BYTES: i64 = 256 * 1024;
/// How often a running subagent's log is read again (the web's `POLL_MS`).
const LOG_POLL: Duration = Duration::from_millis(1200);

/// Hands the whole text of a row to the clipboard (`copyReady`).
fn copy_row(qt: &Qt, state: &ChatState, keys: &HashMap<String, String>, grouping: bool, key: &str) {
    let snapshot = state.snapshot();
    let results = call_results(&snapshot.entries, &snapshot.active_tools);
    let rows = transcript(&snapshot, &mut keys.clone(), grouping);
    let row = rows.iter().find(|row| row.key() == key).map(|row| view_row(row, &results));
    if let Some(text) = row.and_then(|row| row["markdown"].as_str().map(str::to_owned)) {
        let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.copy_ready(QString::from(text.as_str())));
    }
}

/// Shows a subagent's log in the session `qt`: its newest part, the older ones and what it was told as `asked`, and what is
/// written after while it runs. A read whose link is lost is made again over the next one.
async fn follow_log(
    qt: Qt,
    shared: Arc<Shared>,
    chats: Arc<AtomicU64>,
    mine: u64,
    file: String,
    mut running: bool,
    mut asked: tokio::sync::mpsc::UnboundedReceiver<LogAsk>,
) {
    let read = |part: Value| {
        let mut args = json!({ "sessionFile": file });
        args.as_object_mut().into_iter().for_each(|args| args.extend(part.as_object().cloned().unwrap_or_default()));
        ask(&shared, SESSION_FILES, "readSubagent", args)
    };
    let unread = |error: CallError| ChatChange::Problem(format!("Its transcript could not be read: {error}"));
    let mut log = LogRead::default();
    // The brief as its own read had it, or why that failed.
    let mut told: Option<Result<String, String>> = None;
    let known = |log: &LogRead, told: &Option<Result<String, String>>| {
        let whole = log.start == 0;
        let brief = whole.then(|| agent_log::brief(&log.entries)).flatten().or_else(|| told.clone()?.ok());
        let problem = told.as_ref().and_then(|told| told.as_ref().err());
        let known = json!({ "file": file, "whole": whole, "model": agent_log::model(&log.entries), "brief": brief, "briefProblem": problem });
        ChatChange::Log(known.to_string())
    };
    let mut state = ChatState::new(now);
    let mut keys = HashMap::new();
    let mut opened = false;
    let mut poll = tokio::time::interval(LOG_POLL);
    poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    // Once more after it stopped: its last lines may be later than the last look.
    let mut look = true;
    loop {
        let mut grew = false;
        tokio::select! {
            ask = asked.recv() => match ask {
                None => return,
                Some(LogAsk::Running(runs)) => {
                    look |= running || runs;
                    running = runs;
                    continue;
                }
                Some(LogAsk::Older) => {
                    if !opened || log.start == 0 {
                        continue;
                    }
                    apply_chat(&qt, &chats, mine, vec![ChatChange::LoadingOlder(true)]);
                    match read(json!({ "before": log.start, "maxBytes": LOG_PAGE_BYTES })).await {
                        Ok(page) => {
                            log.prepend(&page);
                            grew = true;
                        }
                        Err(error) => apply_chat(
                            &qt,
                            &chats,
                            mine,
                            vec![ChatChange::LoadingOlder(false), ChatChange::Problem(format!("Older messages: {error}"))],
                        ),
                    }
                }
                Some(LogAsk::ShowWhole(key)) => {
                    state.show_whole(key);
                    grew = true;
                }
                Some(LogAsk::CopyWhole(key)) => {
                    copy_row(&qt, &state, &keys, shared.grouping(), &key);
                    continue;
                }
                Some(LogAsk::Brief) => {
                    let words = read(json!({ "before": LOG_PAGE_BYTES, "maxBytes": LOG_PAGE_BYTES })).await;
                    told = Some(match words {
                        Ok(page) => Ok(agent_log::brief(&agent_log::entries(&page)).unwrap_or_else(|| "Its log does not say.".to_owned())),
                        Err(error) => Err(format!("It could not be read: {error}")),
                    });
                    apply_chat(&qt, &chats, mine, vec![known(&log, &told)]);
                }
            },
            _ = poll.tick(), if running || look => {
                look = false;
                // What was written since comes in pages: the last one brings no more bytes.
                while opened {
                    let page = match read(json!({ "fromByte": log.next })).await {
                        Ok(page) => page,
                        Err(error) => {
                            apply_chat(&qt, &chats, mine, vec![unread(error)]);
                            break;
                        }
                    };
                    if page["reset"] == true {
                        // The file was replaced: it opens again on its newest part.
                        opened = false;
                        break;
                    }
                    let (from, more) = log.append(&page);
                    grew |= more;
                    if log.next <= from {
                        break;
                    }
                }
                if !opened {
                    match read(json!({ "maxBytes": LOG_PAGE_BYTES })).await {
                        Ok(page) => {
                            log.open(&page);
                            (opened, grew) = (true, true);
                        }
                        // One that has just begun may have no file yet: it is looked for again while it runs.
                        Err(error) => apply_chat(&qt, &chats, mine, vec![unread(error)]),
                    }
                }
            }
        }
        if grew {
            state.set_window(log.entries.clone(), log.start > 0, false);
            apply_chat(&qt, &chats, mine, vec![
                known(&log, &told),
                ChatChange::Rows(rows_json(&mut state, &mut keys, shared.grouping()), Vec::new()),
                ChatChange::HasOlder(log.start > 0),
                ChatChange::LoadingOlder(false),
                ChatChange::Problem(String::new()),
            ]);
        }
    }
}

/// The subagent log a session shows: its follower, and the way to ask it.
struct AgentLog {
    file: String,
    task: tokio::task::AbortHandle,
    asks: tokio::sync::mpsc::UnboundedSender<LogAsk>,
}

enum LogAsk {
    /// The part before the first line read.
    Older,
    /// Its agent runs, or has stopped.
    Running(bool),
    /// What it was told (`omp_core::agent_log::brief`), from the log's beginning.
    Brief,
    /// A long message's row is shown whole, or its text goes to the clipboard.
    ShowWhole(String),
    CopyWhole(String),
}

/// The chat followed now.
struct OpenChat {
    thread_id: String,
    /// What a new chat is called before it has an id (`omp_core::unsent`); its id for any other.
    name: String,
    session_file: Option<String>,
    folder: String,
    working: Arc<AtomicBool>,
    task: tokio::task::AbortHandle,
    /// What the window asks of the chat's task.
    commands: tokio::sync::mpsc::UnboundedSender<Command>,
    /// The link it is followed over; none while its open waits for one, and then goes on by itself.
    link: Arc<Mutex<Option<Weak<Connection>>>>,
    /// It is open on the server over that link.
    open: Arc<AtomicBool>,
    /// The time of its newest message here (ms, the server's clock); 0 before any.
    newest: Arc<AtomicU64>,
    /// The older messages its view asks for while it opens.
    older: Arc<OlderAsked>,
}

impl OpenChat {
    /// What omp's copy of a message sent into it at `at` is later than (`omp_core::sending::copy_after`).
    fn copy_after(&self, at: i64) -> f64 {
        let newest = Some(self.newest.load(Ordering::SeqCst)).filter(|newest| *newest > 0).map(|newest| newest as f64);
        let live = self.open.load(Ordering::SeqCst)
            && self.link.lock().unwrap().as_ref().is_some_and(|link| link.strong_count() > 0);
        omp_core::sending::copy_after(newest, live, at)
    }

    fn is_open_over(&self, connection: &Arc<Connection>) -> bool {
        self.open.load(Ordering::SeqCst)
            && self.link.lock().unwrap().as_ref().is_some_and(|link| link.ptr_eq(&Arc::downgrade(connection)))
    }
}

/// What the window asks of the chat's task.
/// The most windows read to close the gap between a kept copy and the newest messages: more than that is days of a busy
/// chat, which the reader scrolls up to.
const GAP_WINDOWS: u32 = 4;
/// How long an opened source waits for its colours before it shows without them.
const COLOURS_AWAITED: Duration = Duration::from_millis(60);

/// A read of the open chat's file that went beside the chat, as it came back.
enum FileRead {
    /// The newest entries: a turn ended, or omp continues elsewhere.
    Newest(Result<follow::NewestRead, CallError>),
    /// The window before `before`: the next one for scrolling up, or one of the gap's.
    Older { before: String, read: Result<(Vec<Value>, bool), CallError> },
    Gap { before: String, read: Result<(Vec<Value>, bool), CallError> },
    /// An entry read whole for an opened card.
    Entry(Value),
    /// It could not be read: what was asked for (a call's id, an entry's).
    Unread(String),
    /// The file omp has written for a new chat.
    Named(Option<String>),
    /// Where the first event is that this chat does not show (`ShownWhere`), or empty: it shows them all.
    Behind(String),
    /// The dialogs still open (`openRequests`).
    Asks(Vec<Value>),
    /// The chat's subagents, the live and the ended ones and how many more ended; None when they could not be read.
    Agents(Option<(Vec<Value>, Vec<Value>, usize)>),
}

/// Reads what opened cards wait for (`Command::Whole`, `Command::WholeEntry`) beside the chat. Gives back those of which
/// the chat does not know yet what was left out: they are asked for again as more of the chat is here.
fn read_wholes(
    reads: &mut tokio::task::JoinSet<FileRead>,
    connection: &Arc<Connection>,
    file: &str,
    state: &ChatState,
    wholes: impl IntoIterator<Item = Command>,
) -> Vec<Command> {
    let mut unknown = Vec::new();
    for whole in wholes {
        let (asked, cuts) = match whole {
            Command::Whole(call_id) => (call_id.clone(), state.cut_parts(&call_id)),
            Command::WholeEntry(id) => (id.clone(), vec![CutResult::Entry(id)]),
            _ => continue,
        };
        if cuts.is_empty() {
            unknown.push(Command::Whole(asked));
            continue;
        }
        for cut in cuts {
            let (connection, file, asked) = (Arc::clone(connection), file.to_owned(), asked.clone());
            reads.spawn_on(
                async move {
                    let read = follow::read_entry(&connection, &file, &cut).await;
                    read.map_or(FileRead::Unread(asked), FileRead::Entry)
                },
                runtime().handle(),
            );
        }
    }
    unknown
}

/// The file omp has written for a new chat. From the chat's state, not by opening the chat again: each open is a view the
/// server counts, and that chat's omp then ran on for as long as the app did.
async fn named(connection: Arc<Connection>, thread_id: String) -> FileRead {
    let state = models::chat_state(&connection, &thread_id).await;
    FileRead::Named(state.ok().and_then(|state| state["sessionFile"].as_str().map(str::to_owned)))
}

/// A new chat whose file is not named yet is asked for it again after this long.
const NAMED_AGAIN: Duration = Duration::from_secs(1);

/// How often the open chat says how far it is, and how long one found behind is not read again (the web's `ShownSaid`).
const SAY_SHOWN_EVERY: Duration = Duration::from_secs(15);
const CATCH_UP_EVERY: Duration = Duration::from_secs(60);

enum Command {
    /// The next older window of the file.
    Older,
    /// A call's card opened while its result or arguments came cut (its call id): their entries are read whole.
    Whole(String),
    /// What the window left out of an entry was opened (its id).
    WholeEntry(String),
    /// A dialog was answered here: its card goes.
    Answered(String),
    /// Edit one of your messages (its entry id).
    Edit(String),
    /// A long message's row is shown whole, or its text goes to the clipboard.
    ShowWhole(String),
    CopyWhole(String),
    /// A message typed while a new chat was opening: sent once it is open.
    Send(Message),
    /// The chat's omp ended before it took a message: the chat opens again.
    OpenAgain,
    /// A message went out (its `Sending`'s id), which starts a turn (`turn`): the chat works from here on, unless it holds
    /// omp's copy already, as one that was opening or waited for its link does: the reply may even be over by then.
    Sent { id: u64, turn: bool },
    /// omp took a message; its turn brings it back.
    Taken,
    /// It did not get there, or started no turn.
    NoTurn,
    /// The look's "Group tool calls" changed: the rows are drawn again.
    Regroup,
    /// A notice's × (its id).
    DismissNotice(i64),
    /// The services this chat started changed (`Shared::services`).
    Services,
    /// A `!!` command or `$$` code sent from here (its input): its row says "not in context" once omp runs it.
    ExpectShell(String),
    /// The toast's time is up (its id).
    DismissToast(i64),
    /// The sign-in ended: its page goes.
    ClearSignIn,
    /// Signed in again to the provider a row called by this name.
    SignedIn(String),
    /// The chat's continue time or usage pause changed: its status is drawn again.
    Restatus,
    /// One of omp's goal operations (`create` with its objective and budget, `pause`, `resume`, `drop`).
    Goal { op: String, objective: Option<String>, budget: Option<i64> },
    /// Read all the subagents that ended (`Session::read_all_agents`).
    AllAgents,
    /// Read the side questions (`get_btw_history`).
    BtwRead,
    /// Ask a side question, or a follow-up in a topic.
    BtwAsk { question: String, record_id: Option<String> },
    /// Stop a side question's answer (its topic).
    BtwCancel(String),
    /// The Questions panel shows this topic.
    BtwSelect(String),
    /// The Questions panel shows the side questions, or no longer does.
    BtwShown(bool),
}

#[derive(Default)]
struct Shared {
    connection: Mutex<Option<Arc<Connection>>>,
    /// Told at each new link.
    linked: tokio::sync::watch::Sender<u64>,
    /// The server shown: what is kept of its answers is kept under it (`LastShown`).
    server: Mutex<String>,
    /// The chat whose Stop is on its way (its id), or its reply not ended yet; empty for none.
    stopping: Mutex<String>,
    /// Wakes the connection loop when its backoff should be skipped.
    reconnect_now: tokio::sync::Notify,
    chat: Mutex<Option<OpenChat>>,
    folder: tokio::sync::watch::Sender<String>,
    /// The chat list as the sidebar draws it, kept current by `follow_chat_list`.
    list: Mutex<ChatList>,
    /// The number of the search's read of the older chats: a newer search, or its end, stops an earlier read.
    older_read: AtomicU64,
    menu: Mutex<MenuData>,
    workbench: Mutex<WorkbenchData>,
    /// What the person posted in Workbench that the server has not answered yet; read from this computer's copy once.
    outbox: Mutex<Outbox>,
    outbox_read: AtomicBool,
    /// What the person changed of a thread, and on the pages (`Session::press`), that is on its way (`omp_core::pressed`).
    thread_presses: Mutex<Pressed<Value>>,
    page_presses: Mutex<Pressed<Value>>,
    /// The Ports panel shows: the shares are read again as they change.
    shares_shown: AtomicBool,
    /// The services the open chat started that are shared by themselves.
    services: Mutex<Services>,
    /// What of the disk is followed: for the Files panel, and for the viewer's file.
    files_watch: Mutex<FilesWatch>,
    /// The Settings page's scope: its settings in force, kept current by the store's changes.
    config_follow: Mutex<Option<ConfigFollow>>,
    /// The Files panel's uploads and downloads: whether each was cancelled, by id.
    transfers: Mutex<HashMap<i32, Arc<AtomicBool>>>,
    ahead: Mutex<Ahead>,
    next_transfer: std::sync::atomic::AtomicI32,
    /// The message box's attachments.
    held: Mutex<attachments::Held>,
    /// The files of Workbench's boxes on their way up, by their numbers.
    going_up: Mutex<HashMap<i32, attachments::GoingUp>>,
    /// What the box held for the chats left, by the key their text is kept under (`Session::box_key`).
    held_for: Mutex<Vec<(String, attachments::Held)>>,
    /// The messages on their way into a chat, shown in it from the press on (`Session::show_rows`).
    sending: Mutex<Vec<Sending>>,
    /// Those whose chat holds omp's copy by now: each stands in the window until the rows with that copy are drawn
    /// (`rows_change`). Taken off before, a message was gone from the screen till they came. Locked after `sending`.
    landed: Mutex<Vec<Sending>>,
    next_sending: AtomicU64,
    /// The message asked back into the box while it is on its way.
    wanted_back: Mutex<Option<WantedBack>>,
    /// The window closed: its link does not come back.
    closed: AtomicBool,
    /// The open chat's draft, and the number of the box's latest switch (a draft task of an earlier chat tells nothing).
    draft: Mutex<Option<drafts::DraftHandle>>,
    /// The key a new chat's text is kept under, also once the chat has an id, until its box was emptied.
    new_chat_draft: Mutex<Option<String>>,
    draft_generation: AtomicU64,
    /// Workbench's boxes that show, by their keys.
    boxes: Mutex<HashMap<String, drafts::DraftHandle>>,
    /// The look's "Group tool calls" is off (its default, as the web's, is on).
    ungrouped: AtomicBool,
    /// Every device's look and its revision, as the server said last (`A1.appLookStore`).
    server_look: Mutex<(Value, Value)>,
    /// The look changed here that the server has not taken yet: it goes over the next link when there is none. One is
    /// sent at a time.
    unsent_look: Mutex<Option<Value>>,
    look_sending: tokio::sync::Mutex<()>,
    /// The attention inbox, and the running chats as last read (none before the first read: nothing is notified then).
    inbox: Mutex<Inbox>,
    running: Mutex<Option<Vec<Running>>>,
    /// The window is in front: the open chat's outcomes are seen, not put in the inbox.
    window_active: AtomicBool,
    /// The dashboard, an agent's page or one of its helpers lies over the open chat: they are not seen.
    covered: AtomicBool,
    /// A file does.
    file_over: AtomicBool,
    /// It follows a helper's log only, over a window's link (`Session::start_log`).
    log_only: AtomicBool,
    /// The subagent log it shows then.
    agent_log: Mutex<Option<AgentLog>>,
    /// The cards of replies on screen, each running its program (`omp_core::cards`), by the id `cardStart` gave.
    cards: Mutex<HashMap<String, omp_core::cards::Card>>,
    next_card: AtomicU64,
}

/// A thread open in Workbench: its id ("" for none), and the thread once read.
#[derive(Default)]
struct OpenThread {
    id: String,
    thread: Option<Value>,
}

/// Where a thread is open: the side panel, the dashboard, or the round of questions over them.
#[derive(Clone, Copy, PartialEq)]
enum Place {
    Panel,
    Dashboard,
    Round,
}
const PLACES: [Place; 3] = [Place::Panel, Place::Dashboard, Place::Round];

/// No thread is shown anywhere, as with another server or none.
fn no_threads() -> impl Iterator<Item = Change> {
    let none = PLACES.into_iter().map(|place| Change::Thread(place, String::new()));
    std::iter::once(Change::Threads(ListShown::default())).chain(none)
}

/// Workbench as the window shows it: the list, and the thread open in each place.
#[derive(Default)]
struct WorkbenchData {
    list: Option<Value>,
    /// The threads chats share, as the status hub has them (`threads::is_of`); null for none.
    shares: Value,
    /// What the questions that wait need of the person (`threads::question_types`); null on a server that does not say.
    types: Value,
    /// Those that go ahead by themselves (`threads::question_clocks`).
    clocks: Value,
    open: [OpenThread; PLACES.len()],
    /// Every thread is read, not the start list (`needAllThreads`).
    all: bool,
    /// The threads read, by id, as kept current since: a chat's read ahead with it (`preload_threads`), and any opened.
    kept: HashMap<String, Value>,
    /// The chats whose open threads an earlier launch kept were loaded (`load_threads`).
    loaded: HashSet<String>,
    /// The kept threads current on this connection (`connection`): one of these opens with no read.
    fresh: HashSet<String>,
    /// The chats whose open threads were read ahead on this connection.
    preloaded: HashSet<String>,
    /// The connection `fresh` and `preloaded` hold for (its number, 0 for none yet); another one starts them over.
    connection: u64,
}

impl WorkbenchData {
    /// A new connection forgets which threads are current: changes may have been missed meanwhile.
    fn on_connection(&mut self, connection: &Connection) {
        if self.connection != connection.number() {
            self.connection = connection.number();
            self.fresh.clear();
            self.preloaded.clear();
        }
    }

    /// Whether `read` is the thread `id` as the list has it. One that was closed, or went to another chat, while the link
    /// was away is not among its chat's open threads, and so was taken for unchanged: it opened as it had been before.
    fn as_listed(&self, id: &str, read: &Value) -> bool {
        let threads = self.list.as_ref().and_then(|list| list["threads"].as_array());
        threads.into_iter().flatten().find(|thread| thread["id"] == id).is_none_or(|listed| {
            listed["updatedAt"] == read["summary"]["updatedAt"] && listed["entries"] == read["summary"]["entries"]
        })
    }

    /// One chat's open threads among those kept, the ones shared with it too.
    fn owned<'a>(&'a self, owner: &'a str) -> impl Iterator<Item = (&'a String, &'a Value)> + 'a {
        self.kept.iter().filter(move |(_, read)| {
            threads::is_of(&read["summary"], owner, &self.shares) && read["summary"]["state"] != "closed"
        })
    }

    /// The chats that have the thread and whose open threads are all here.
    fn preloaded_of(&self, summary: &Value) -> Vec<String> {
        self.preloaded.iter().filter(|chat| threads::is_of(summary, chat, &self.shares)).cloned().collect()
    }

    /// Keeps one chat's open threads on this computer, for the next launch (`threads/<chat>.json`, the latest 12 chats).
    fn save(&self, owner: &str) {
        let reads: Vec<&Value> = self.owned(owner).map(|(_, read)| read).collect();
        let Some(path) = omp_core::kept::state_file(&format!("threads/{owner}.json")) else { return };
        omp_core::kept::write(&path, &json!(reads));
        let Some(folder) = path.parent() else { return };
        let Ok(files) = std::fs::read_dir(folder) else { return };
        let mut files: Vec<(std::time::SystemTime, std::path::PathBuf)> = files
            .filter_map(Result::ok)
            .filter(|file| file.path().extension().is_some_and(|ext| ext == "json"))
            .filter_map(|file| Some((file.metadata().ok()?.modified().ok()?, file.path())))
            .collect();
        files.sort();
        for (_, old) in files.iter().take(files.len().saturating_sub(12)) {
            omp_core::kept::forget(old);
        }
    }
}

/// Loads the chat's open threads as an earlier launch kept them, once: they show while the server is asked.
fn load_threads(shared: &Shared, owner: &str) {
    if !shared.workbench.lock().unwrap().loaded.insert(owner.to_owned()) {
        return;
    }
    let path = omp_core::kept::state_file(&format!("threads/{owner}.json"));
    let kept = path.map(|path| omp_core::kept::read(&path)).and_then(|kept| kept.as_array().cloned()).unwrap_or_default();
    let mut workbench = shared.workbench.lock().unwrap();
    for read in kept {
        if let Some(id) = read["summary"]["id"].as_str() {
            workbench.kept.entry(id.to_owned()).or_insert(read);
        }
    }
}

/// The small files read, for the next time one opens (`omp_core::files::Kept`).
static FILES: LazyLock<Mutex<files::Kept>> = LazyLock::new(Mutex::default);

/// The pages each Office file had when it was opened last, by its place: they show while the server looks whether it changed.
static PAGES: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Mutex::default);

/// What a file is kept under.
fn files_place(server: &str, folder: &str, path: &str) -> String {
    format!("{server}\n{folder}\n{path}")
}

/// The pictures that texts show (`omp_core::text_pictures`); None on a computer with no folder to keep them in.
static PICTURES: LazyLock<Option<Mutex<Pictures>>> = LazyLock::new(|| text_pictures::dir().map(|dir| Mutex::new(Pictures::read(dir))));
/// One comes after the other, so that what the person asks for meanwhile does not wait behind them all.
static PICTURES_COME: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// The picture as the folder has it now, loaded unless this computer has that very version. None when the line went, which
/// says nothing of it.
async fn picture_now(connection: &Arc<Connection>, server: &str, folder: &str, path: &str) -> Option<Result<Value, String>> {
    let place = files_place(server, folder, path);
    let (Some(pictures), Some(dir)) = (PICTURES.as_ref(), text_pictures::dir()) else {
        return Some(Err("This computer has no folder to keep it in. Click to open it.".to_owned()));
    };
    let lost = std::sync::atomic::AtomicBool::new(false);
    let gone = &lost;
    let call = move |method: &'static str, args: Value| async move {
        connection.call(files::WORKSPACE_FILES, method, args).await.map_err(|error| {
            if matches!(error, CallError::Ended(_)) {
                gone.store(true, Ordering::SeqCst);
            }
            match error {
                // As the viewer says it: which file, and of which folder.
                CallError::App(error) if error.code == "not_found" => format!("{path} is not in {folder}."),
                error => error.to_string(),
            }
        })
    };
    let come = async {
        let kept = pictures.lock().unwrap().kept(&place);
        if let Some(kept) = kept {
            let is_new = pictures.lock().unwrap().is_new(&place);
            if is_new || text_pictures::is_same(&place, folder, path, &kept, call).await? {
                return Ok(kept);
            }
        }
        let _turn = PICTURES_COME.lock().await;
        // Named twice, it comes once.
        let here = {
            let pictures = pictures.lock().unwrap();
            pictures.kept(&place).filter(|_| pictures.is_new(&place))
        };
        if let Some(here) = here {
            return Ok(here);
        }
        let opened = files::open(folder, path, files::CHUNK_BYTES, connection.has_capability("host.file-open"), call).await?;
        let opened = Arc::new(opened);
        // A click on it opens it at once.
        FILES.lock().unwrap().keep(&place, &opened);
        text_pictures::load(&place, folder, path, &opened, &dir, crate::light_copy::picture_size, call).await
    };
    let came: Result<Picture, String> = come.await;
    if lost.load(Ordering::SeqCst) {
        return None;
    }
    Some(came.map(|picture| {
        let mut pictures = pictures.lock().unwrap();
        pictures.keep(&place, &picture);
        pictures.shown(&picture)
    }))
}

/// The files that texts on the screen link to and that are not here yet.
#[derive(Default)]
struct Ahead {
    /// Each file's place, folder and path, the one shown last at the end.
    wanted: Vec<(String, String, String)>,
    /// Not worth asking for ahead again: longer ones, and links to nothing.
    passed: HashSet<String>,
    loading: bool,
}
/// The links waiting at most.
const MOST_AHEAD: usize = 12;
/// What is loaded before anyone clicks its link: the notes, plans and settings a reply points to.
const AHEAD_BYTES: u64 = 64 * 1024;

/// Loads the files that texts link to, one after another while nothing else is asked of the server (the web's
/// `openedFiles`), until none is wanted.
async fn load_ahead(shared: Arc<Shared>) {
    loop {
        let link = shared.connection().filter(|link| link.has_capability("host.file-open"));
        if let Some(connection) = &link {
            connection.when_none_waits().await;
        }
        let (place, folder, path) = {
            let mut ahead = shared.ahead.lock().unwrap();
            match (&link, ahead.wanted.pop()) {
                (Some(_), Some(file)) => file,
                _ => {
                    ahead.loading = false;
                    return;
                }
            }
        };
        let Some(connection) = link else { return };
        // An Office file shows its pages and an archive its names, none of their own bytes.
        if FILES.lock().unwrap().get(&place).is_some() || makes_pages(&connection, &path) || files::is_archive(&path) {
            continue;
        }
        let asked = json!({ "folder": folder, "path": path, "most": AHEAD_BYTES });
        let came = match connection.call(files::WORKSPACE_FILES, "open", asked).await {
            Ok(answer) => files::Opened::of(answer).ok().filter(|file| file.bytes.is_some()),
            Err(CallError::App(_)) => None,
            // The line went: the next text shown asks again.
            Err(CallError::Ended(_)) => continue,
        };
        match came {
            Some(file) => FILES.lock().unwrap().keep(&place, &Arc::new(file)),
            None => {
                shared.ahead.lock().unwrap().passed.insert(place);
            }
        }
    }
}

/// Whether the server shows this file as pages: Word's, PowerPoint's and Excel's.
fn makes_pages(connection: &Connection, path: &str) -> bool {
    files::office(path).is_some() && connection.has_capability(files::HAS_PAGES)
}

/// The table, JSON, notebook or archive on the screen, as it was read (`omp_core::previews`).
struct Preview {
    /// It holds the table, for its order.
    reader: Arc<Reader>,
    path: String,
    text: Arc<str>,
    /// `viewedParts`.
    parts: String,
}

impl Preview {
    /// `cut`: the text is only the file's first part.
    async fn of(reader: Arc<Reader>, path: &str, text: Arc<str>, cut: bool) -> Preview {
        let read = match files::ending_of(path).as_str() {
            "ipynb" => reader.notebook(Arc::clone(&text), files::cache_dir().as_deref()).await,
            "json" | "jsonl" | "ndjson" => reader.json(path, Arc::clone(&text)).await,
            _ => reader.table(path, Arc::clone(&text), cut).await,
        };
        Preview { reader, path: path.to_owned(), text, parts: read.unwrap_or_else(|_| UNREAD.to_owned()) }
    }
}

/// What the viewer shows of a file as it was `opened`, or why not.
async fn viewed_fields<C, Fut>(folder: &str, path: &str, all: bool, file: &files::Opened, call: C) -> (Value, Option<Preview>)
where
    C: Fn(&'static str, Value) -> Fut,
    Fut: std::future::Future<Output = Result<Value, String>>,
{
    match files::view(folder, path, files::cache_dir().as_deref(), all, file, call).await {
        Ok(Value::Object(mut fields)) => {
            fields.insert("state".into(), json!("shown"));
            // Unsaved edits kept from last time come back when they differ from the file.
            let kept = omp_core::kept::unsaved_file(folder, path).and_then(|file| omp_core::kept::unsaved(&file, folder, path));
            // `get`, not `[…]`: indexing a map panics on a missing key, and a PDF's answer has no `editable`.
            let editable = fields.get("editable").and_then(Value::as_bool) == Some(true);
            if let (Some((text, hash)), true) = (kept, editable) {
                if fields.get("text").and_then(Value::as_str) != Some(text.as_str()) {
                    fields.insert("unsaved".into(), json!({ "text": text, "hash": hash }));
                }
            }
            let mut preview = None;
            if matches!(fields.get("viewer").and_then(Value::as_str), Some("table" | "json" | "notebook")) {
                let cut = fields.get("cut").and_then(Value::as_bool) == Some(true);
                // The window needs the words themselves only to edit them.
                let text: Arc<str> = match if editable { fields.get("text").cloned() } else { fields.remove("text") } {
                    Some(Value::String(text)) => text.into(),
                    _ => "".into(),
                };
                let read = Preview::of(Arc::default(), path, text, cut).await;
                // JSON that is none, or only the first part of it, is its text.
                if fields["viewer"] == "json" && read.parts == UNREAD {
                    fields.insert("viewer".into(), json!("text"));
                    fields.insert("text".into(), json!(&*read.text));
                } else {
                    preview = Some(read);
                }
            }
            (Value::Object(fields), preview)
        }
        Ok(_) => (json!({ "state": "failed", "error": "the answer was not a file" }), None),
        Err(why) => (json!({ "state": "failed", "error": why }), None),
    }
}

/// Shows a file in the viewer (`set`, on the window's thread) with a source's colours: with its words when they are soon
/// there (or the file is read again, `quiet`, in its colours), else after them. A file of 160 KB, whose colours take most of
/// a second, showed nothing until then.
async fn show_viewed<F>(qt: &Qt, opened: &Arc<AtomicU64>, mine: u64, path: &str, fields: &Value, quiet: bool, set: F)
where
    F: FnOnce(Pin<&mut qobject::Session>, Value, &str) + Send + 'static,
{
    let source = matches!(fields["viewer"].as_str(), Some("text" | "html" | "json")).then(|| fields["text"].as_str().unwrap_or_default().to_owned());
    let mut colouring = source.map(|text| {
        let path = path.to_owned();
        tokio::task::spawn_blocking(move || files::colouring(&text, &path).map(|colours| colours.to_string()).unwrap_or_default())
    });
    let colours = match colouring.as_mut() {
        None => Some(String::new()),
        Some(work) if quiet => Some(work.await.unwrap_or_default()),
        Some(work) => tokio::time::timeout(COLOURS_AWAITED, work).await.ok().map(Result::unwrap_or_default),
    };
    let late = if colours.is_none() { colouring } else { None };
    let (still, fields) = (Arc::clone(opened), fields.clone());
    let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
        if still.load(Ordering::SeqCst) == mine {
            set(session, fields, &colours.unwrap_or_default());
        }
    });
    let Some(work) = late else { return };
    let Ok(colours) = work.await else { return };
    let still = Arc::clone(opened);
    let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
        if still.load(Ordering::SeqCst) == mine {
            session.set_viewed_colours(QString::from(colours.as_str()));
        }
    });
}

/// Reads the chat's open threads ahead once it opened (the owner, Dec 19: "the chat loads first … then immediately u load
/// all the threads and constantly keep them updated … so opening any resources in this chat will be instant"): those
/// kept from an earlier launch are sent as `have`, so only threads that changed come; once per chat and connection.
async fn preload_threads(shared: Arc<Shared>, connection: Arc<Connection>, owner: String) {
    load_threads(&shared, &owner);
    let have: serde_json::Map<String, Value> = {
        let mut workbench = shared.workbench.lock().unwrap();
        workbench.on_connection(&connection);
        if !workbench.preloaded.insert(owner.clone()) {
            return;
        }
        workbench.owned(&owner).map(|(id, read)| (id.clone(), json!(threads::held(read)))).collect()
    };
    // In pieces (`more`), each asked for once the last came and nothing else waits, so what the person asks for goes first.
    // A thread longer than one piece is kept once all of it is here.
    let mut have = have;
    let mut begun: HashMap<String, Value> = HashMap::new();
    loop {
        connection.when_none_waits().await;
        let Ok(read) = threads::read_open(&connection, &owner, &have).await else {
            shared.workbench.lock().unwrap().preloaded.remove(&owner);
            return;
        };
        let mut workbench = shared.workbench.lock().unwrap();
        if workbench.connection != connection.number() {
            return;
        }
        let more = read["more"] == true;
        let mut read = read;
        let Value::Array(piece) = read["threads"].take() else { break };
        let last = !more || piece.is_empty();
        for came in piece {
            let Some(id) = came["summary"]["id"].as_str().map(str::to_owned) else { continue };
            let thread = threads::joined(begun.get(&id).or_else(|| workbench.kept.get(&id)), came);
            let here = thread["entries"].as_array().map_or(0, Vec::len);
            have.insert(id.clone(), json!(here));
            if here as u64 >= thread["summary"]["entries"].as_u64().unwrap_or(0) {
                begun.remove(&id);
                workbench.kept.insert(id, thread);
            } else {
                begun.insert(id, thread);
            }
        }
        if last {
            break;
        }
    }
    let quoted = threads::read_quotes(&connection, json!({ "owner": owner })).await;
    let mut workbench = shared.workbench.lock().unwrap();
    if workbench.connection != connection.number() {
        return;
    }
    // The person's own words under what was posted in them, for all of them at once.
    for (id, quotes) in quoted.into_iter().flatten() {
        if let Some(read) = workbench.kept.get_mut(&id) {
            read["quotes"] = quotes;
        }
    }
    // Those not sent are current as kept, but for the ones that are no longer this chat's open threads.
    let current = workbench.owned(&owner).filter(|(id, read)| workbench.as_listed(id, read));
    let ids: Vec<String> = current.map(|(id, _)| id.clone()).collect();
    workbench.fresh.extend(ids);
    workbench.save(&owner);
}

/// A change to a thread read ahead is applied to it in place (its entry appended); one it cannot place is no longer
/// current, and is read when it opens. A new thread of a preloaded chat is kept whole from its first entry.
fn keep_change(shared: &Shared, connection: &Connection, change: &Value) {
    let Some(id) = change["id"].as_str() else { return };
    let mut workbench = shared.workbench.lock().unwrap();
    workbench.on_connection(connection);
    let preloaded = workbench.preloaded_of(&change["summary"]);
    if preloaded.is_empty() && !workbench.kept.contains_key(id) {
        return;
    }
    let was = workbench.kept.get(id);
    let current = was.is_none() || workbench.fresh.contains(id);
    let next = match was {
        Some(kept) => threads::after_change(Some(kept), change),
        None => (change["summary"]["entries"] == 1 && change.get("entry").is_some())
            .then(|| json!({ "summary": change["summary"], "entries": [change["entry"]] })),
    };
    match next {
        Some(next) => {
            workbench.kept.insert(id.to_owned(), next);
            if current {
                workbench.fresh.insert(id.to_owned());
            }
        }
        None => {
            workbench.fresh.remove(id);
        }
    }
    // Only a chat whose threads are all here: its file holds them all.
    for chat in preloaded {
        workbench.save(&chat);
    }
}

/// Takes the shares as the server has them now: Workbench shows them, and a chat's kept threads are the ones it has. A chat
/// the list does not name comes with the list, read again.
async fn take_shares(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64, connection: &Connection, shares: Value) {
    let named = {
        let mut workbench = shared.workbench.lock().unwrap();
        workbench.shares = shares.clone();
        workbench.on_connection(connection);
        for chat in &workbench.preloaded {
            workbench.save(chat);
        }
        workbench.list.as_ref().is_some_and(|list| threads::names_all(list, &shares))
    };
    shared.last_shown().keep(SHARES_SHOWN, &shares);
    apply(qt, generation, mine, shares_now(shared).into_iter().collect());
    if !named {
        read_list(qt, shared, generation, mine, connection).await;
    }
}

/// Takes what the questions that wait need as the server has it now; null: it does not sort them.
fn take_types(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64, section: &Value) {
    let types = if section.is_null() { Value::Null } else { threads::question_types(section) };
    shared.last_shown().keep(TYPES_SHOWN, &types);
    shared.workbench.lock().unwrap().types = types;
    // The list with them: how many threads wait is by them.
    let list = list_shown(shared);
    let mut changes = vec![types_now(shared)];
    if !list.json.is_empty() {
        changes.push(Change::Threads(list));
    }
    apply(qt, generation, mine, changes);
}

/// Takes the questions that go ahead by themselves as the server has them now.
fn take_clocks(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64, section: &Value) {
    let clocks = threads::question_clocks(section);
    shared.last_shown().keep(CLOCKS_SHOWN, &clocks);
    shared.workbench.lock().unwrap().clocks = clocks;
    apply(qt, generation, mine, vec![clocks_now(shared)]);
}

/// What the model menu is made from: omp's models and recent ones, the stars and hidden models, the search.
#[derive(Default)]
struct MenuData {
    models: Vec<ChatModel>,
    recent: Vec<String>,
    preferences: Preferences,
    query: String,
    /// When omp last answered with the list, and whether it is being asked now.
    read_at: Option<std::time::Instant>,
    checking: bool,
    /// Why the list could not be read, when there is none to show.
    problem: Option<String>,
}

/// The menu's list read ahead (`preload_menu`) is asked for again after this long.
const MENU_READ_EVERY: Duration = Duration::from_secs(60 * 60);

/// Asks omp for the models, the stars and hidden models. A list read before stays when this one does not come.
async fn read_menu(shared: &Shared, connection: &Connection, thread_id: &str) {
    shared.menu.lock().unwrap().checking = true;
    let (menu, preferences) =
        tokio::join!(models::model_menu(connection, thread_id), models::read_preferences(connection));
    let mut data = shared.menu.lock().unwrap();
    data.checking = false;
    match menu {
        Ok((models, recent)) => {
            (data.models, data.recent) = (models, recent);
            (data.read_at, data.problem) = (Some(std::time::Instant::now()), None);
        }
        Err(error) => data.problem = data.models.is_empty().then(|| error.to_string()),
    }
    if let Ok(preferences) = preferences {
        data.preferences = preferences;
    }
    if !data.models.is_empty() {
        let shown = json!({ "models": data.models, "recent": data.recent, "preferences": data.preferences });
        shared.last_shown().keep(MENU_SHOWN, &shown);
    }
}

impl MenuData {
    /// The list as it was read last, before an earlier start of the app too: the menu opens on it.
    fn show_last(&mut self, menu: &Value) {
        if !self.models.is_empty() {
            return;
        }
        let part = |name: &str| menu[name].clone();
        self.models = serde_json::from_value(part("models")).unwrap_or_default();
        self.recent = serde_json::from_value(part("recent")).unwrap_or_default();
        self.preferences = serde_json::from_value(part("preferences")).unwrap_or_default();
    }
}

/// Reads the model menu's list once the chat and its threads are there, so the menu opens on it: over the owner's link
/// from China the menu waited 17 to 105 s for its list (Dec 22).
async fn preload_menu(shared: &Shared, connection: &Connection, thread_id: &str) {
    let due = {
        let data = shared.menu.lock().unwrap();
        !data.checking && data.read_at.is_none_or(|then| then.elapsed() >= MENU_READ_EVERY)
    };
    if due {
        read_menu(shared, connection, thread_id).await;
    }
}

/// The model menu as QML draws it.
fn menu_json(data: &MenuData) -> String {
    let (sections, hidden) =
        menu_sections(&data.models, &data.recent, &data.preferences.favorites, &data.preferences.hidden, &data.query);
    let mark = |model: &ChatModel| {
        let key = model.key();
        json!({
            "provider": model.provider, "id": model.id, "name": model.name,
            "starred": data.preferences.favorites.contains(&key), "hidden": data.preferences.hidden.contains(&key),
            "key": key,
        })
    };
    let sections: Vec<Value> = sections
        .iter()
        .map(|section| json!({ "key": section.key, "heading": section.heading, "models": section.models.iter().map(mark).collect::<Vec<_>>() }))
        .collect();
    json!({
        "sections": sections,
        "hidden": hidden.iter().map(mark).collect::<Vec<_>>(),
        "searching": !data.query.trim().is_empty(),
        "read": data.read_at.is_some() || !data.models.is_empty(),
        "checking": data.checking,
        "problem": data.problem,
    })
    .to_string()
}

/// One send a bad link cannot lose or double (`host.send-once`, the web app's `sendOnce`): on a server with `capability`
/// it carries one id, and an answer lost with the link sends it again with that id on the next link the app makes, which
/// the server answers with the first one's answer (a Workbench post doubled from China, 2026-12-20). The answer comes
/// with the link that gave it; any other failure stands at once. The server hears how long it took, or that it was lost
/// and why, as `kind` (the web's `timedSend`). `known_id`: the id of one that was sent before. It goes to `server` only:
/// not once this window closed or went to another one (`left_server`).
async fn once<Called>(
    shared: &Arc<Shared>,
    server: &str,
    kind: &str,
    capability: &str,
    known_id: Option<&str>,
    call: impl Fn(Arc<Connection>, Option<String>) -> Called,
) -> Result<(Value, Arc<Connection>), String>
where
    Called: std::future::Future<Output = Result<Value, CallError>>,
{
    let started = std::time::Instant::now();
    let taking = async {
        let mut send_id: Option<String> = None;
        let mut lost: Option<Arc<Connection>> = None;
        let mut tries = 0;
        let mut not_open = 0;
        loop {
            // The link to send on: after a lost answer, or with none now, the next one the app makes.
            let connection = loop {
                if started.elapsed() >= follow::SEND_WITHIN || left_server(shared, server) {
                    return Err((SendLost::NoConnection, "the connection did not come back".to_owned()));
                }
                match shared.connection() {
                    Some(connection)
                        if connection.ended().is_none()
                            && lost.as_ref().is_none_or(|gone| !Arc::ptr_eq(gone, &connection)) =>
                    {
                        break connection
                    }
                    _ => {}
                }
                tokio::time::sleep(Duration::from_millis(250)).await;
            };
            if send_id.is_none() && connection.has_capability(capability) {
                send_id = Some(known_id.map_or_else(follow::new_send_id, str::to_owned));
            }
            tries += 1;
            match call(Arc::clone(&connection), send_id.clone()).await {
                Ok(answer) => return Ok((answer, connection)),
                Err(CallError::Ended(_))
                    if send_id.is_some() && tries < follow::SEND_TRIES && started.elapsed() < follow::SEND_WITHIN =>
                {
                    lost = Some(connection);
                }
                // A link just made opens its chat again beside this: the server knows the chat in a moment. What it turned
                // down it has not taken, so it goes under a new id.
                Err(CallError::App(error)) if error.code == "not_found" && not_open < 60 => {
                    not_open += 1;
                    send_id = None;
                    tokio::time::sleep(Duration::from_millis(500)).await;
                }
                Err(error @ CallError::Ended(_)) => return Err((SendLost::NoAnswer, error.to_string())),
                Err(error) => return Err((SendLost::Refused, error.to_string())),
            }
        }
    };
    tokio::pin!(taking);
    // Told as lost once it took this long, though it goes on being sent; what comes of it later is not told again.
    let (outcome, told) = tokio::select! {
        outcome = &mut taking => (outcome, false),
        () = tokio::time::sleep(follow::SEND_LOST) => {
            let up = shared.connection().is_some_and(|connection| connection.ended().is_none());
            note_send(shared, kind, started, Some(if up { SendLost::NoAnswer } else { SendLost::NoConnection }));
            (taking.await, true)
        }
    };
    if !told {
        note_send(shared, kind, started, outcome.as_ref().err().map(|(why, _)| *why));
    }
    outcome.map_err(|(_, words)| words)
}

/// omp's `steer_subagent` or `wake_subagent` in the chat that `args` name, carried out once however often the link is lost
/// before its answer.
async fn tell_helper(shared: &Arc<Shared>, server: &str, args: Value) -> Result<Value, String> {
    let told = once(shared, server, "helper message", "host.send-once", None, |connection, send_id| {
        let mut args = args.clone();
        if let Some(send_id) = send_id {
            args["sendId"] = json!(send_id);
        }
        async move {
            connection.call("A0.chatSession", "request", args).await.map_err(|error| match error {
                CallError::App(mut error) if error.details.get("omp").is_some_and(|omp| omp["code"] == "unknown_method") => {
                    error.message = "this chat's omp is from before the app's last update and cannot do it yet. It is renewed once the chat rests.".to_owned();
                    CallError::App(error)
                }
                other => other,
            })
        }
    });
    told.await.map(|(answer, _)| answer)
}

/// A message as it goes out, with its pictures (omp's image blocks); `id` is its `Sending`'s, `send_id` the server's name
/// for it (`once`) and its name among those not sent yet (`UNSENT`).
struct Message {
    id: u64,
    send_id: String,
    /// Its chat's id, or a new chat's name (`OpenChat`).
    chat: String,
    text: String,
    images: Vec<Value>,
    delivery: follow::Delivery,
}

/// The person's messages the server has not answered yet, of every window (`omp_core::unsent`).
static UNSENT: LazyLock<unsent::Messages> =
    LazyLock::new(|| unsent::Messages::kept_in(omp_core::kept::state_file(unsent::FILE)));

/// Keeps what is on its way now, beside whatever asked for it: the disk may take a while.
fn keep_unsent() {
    runtime().spawn_blocking(|| UNSENT.save());
}

/// The window lets `chat` go: the messages that waited there for it to open are sent apart from it (`send_left`).
fn leave_messages(shared: &Shared, chat: &OpenChat) {
    free_messages(shared, &chat.name);
    free_messages(shared, &chat.thread_id);
}

fn free_messages(shared: &Shared, chat: &str) {
    let left = UNSENT.leave_chat(chat);
    if !left.is_empty() {
        shared.sending.lock().unwrap().retain(|sending| !left.contains(&sending.send_id));
    }
}

/// The window closed, or shows another server than `server` by now: what is for that one is not its to send any more.
fn left_server(shared: &Shared, server: &str) -> bool {
    shared.closed.load(Ordering::SeqCst) || *shared.server.lock().unwrap() != server
}

/// The send that began last in each chat of each server, and in each server's Workbench (`POSTS`), whichever window began
/// it: the next one goes after it (`in_order`).
static LAST_SENDS: LazyLock<Mutex<HashMap<(String, String), tokio::task::JoinHandle<()>>>> = LazyLock::new(Mutex::default);

/// Workbench's posts among them.
const POSTS: &str = "posts";
/// What its questions are given goes beside those: a tap does not wait for the pictures of a message.
const GIVEN: &str = "given";
fn lane_of(post: &Outgoing) -> &'static str {
    if post.question().is_some() { GIVEN } else { POSTS }
}

/// This computer's own server has another address each time it starts: it goes by one name.
fn one_name(server: &str) -> &str {
    if local::is_local_origin(server) { "local" } else { server }
}

/// Runs `send` once the one that began before it in the same chat (`into`) has been answered or given up. Each looked for
/// a link by itself: of two messages written while there was none, the second often went first (Dec 23).
fn in_order(server: &str, into: &str, send: impl std::future::Future<Output = ()> + Send + 'static) {
    let server = one_name(server);
    let mut last = LAST_SENDS.lock().unwrap();
    last.retain(|_, sending| !sending.is_finished());
    let place = (server.to_owned(), into.to_owned());
    let before = last.remove(&place);
    let sending = runtime().spawn(async move {
        if let Some(before) = before {
            let _ = before.await;
        }
        send.await;
    });
    last.insert(place, sending);
}

/// Sends a message of the person's to a chat that has an id (`file`: its file), after the ones before it there, on its own:
/// a slow link holds up neither the chat nor the box. It shows in the chat from the press on (`Session::shows`) until the
/// chat holds omp's copy of it, and comes back into the box when it did not go.
fn send_in_line(qt: Qt, shared: &Arc<Shared>, thread_id: String, file: Option<String>, message: Message) {
    UNSENT.in_line(&message.send_id);
    let (server, shared) = (shared.server.lock().unwrap().clone(), Arc::clone(shared));
    in_order(&server.clone(), &thread_id.clone(), async move {
        // Another sends it (`leave_messages`).
        if UNSENT.goes(&message.send_id) {
            send_going(qt, shared, server, thread_id, file, message).await;
        }
    });
}

async fn send_going(qt: Qt, shared: Arc<Shared>, server: String, thread_id: String, file: Option<String>, message: Message) {
    let Message { id, send_id, text, images, delivery, .. } = message;
    let sending = send_once(&shared, &server, &thread_id, file.as_deref(), id, &send_id, &text, &images, delivery);
    let Some(sent) = unless_stopped(&send_id, sending).await else { return };
    if sent.is_err() && left_server(&shared, &server) {
        // The window closed, or another server's is open in it: whoever has a link to this one next sends it.
        UNSENT.leave_message(&send_id);
        return;
    }
    UNSENT.done(&send_id);
    keep_unsent();
    // Asked back while it was on its way: it is in omp's queue now.
    let wanted = {
        let mut wanted = shared.wanted_back.lock().unwrap();
        if wanted.as_ref().is_some_and(|one| one.id == id) { wanted.take() } else { None }
    };
    if let (Some(wanted), Ok(_)) = (wanted, &sent) {
        take_back(&qt, &shared, &thread_id, &text, wanted).await;
    }
    if delivery == follow::Delivery::Prompt && sent.as_ref().is_ok_and(|answer| answer["resultFollows"] == true) {
        if let Some(sending) = shared.sending.lock().unwrap().iter_mut().find(|sending| sending.id == id) {
            sending.taken = true;
        }
        tell_chat(&shared, &thread_id, Command::Taken);
        return;
    }
    tell_chat(&shared, &thread_id, Command::NoTurn);
    take_off(&qt, &shared, id, sent.err());
}

/// None when a Stop took the message before it went out (`Session::stop`), which has it from there.
async fn unless_stopped<T>(send_id: &str, sending: impl std::future::Future<Output = T>) -> Option<T> {
    tokio::select! {
        biased;
        () = UNSENT.stopped(send_id) => None,
        sent = sending => Some(sent),
    }
}

/// These messages are on their way in no window any more: a Stop gives them back.
fn no_longer_sending(send_ids: &[String]) {
    for (qt, shared) in SESSIONS.lock().unwrap().iter() {
        let Some(shared) = shared.upgrade() else { continue };
        let of_here = {
            let mut sending = shared.sending.lock().unwrap();
            let before = sending.len();
            sending.retain(|sending| !send_ids.contains(&sending.send_id));
            sending.len() < before
        };
        if of_here {
            if let Some(chat) = shared.chat.lock().unwrap().as_ref() {
                // One of them may have been said to begin a reply.
                let _ = chat.commands.send(Command::NoTurn);
            }
            let _ = qt.on_window(|mut session: Pin<&mut qobject::Session>| {
                session.as_mut().show_rows();
                session.show_queue();
            });
        }
    }
}

/// A message asked back into the box while it was still on its way (`Session::take_queued`).
struct WantedBack {
    /// Its `Sending`'s.
    id: u64,
    queue: String,
    chats: Arc<AtomicU64>,
}

/// Each window's session, for as long as it is there: what comes back to a chat's box goes to the one
/// that shows the chat.
static SESSIONS: Mutex<Vec<(Qt, Weak<Shared>)>> = Mutex::new(Vec::new());

/// Messages for the box of their chat: Stop's queue, an edited one, one that could not be sent.
struct GivenBack {
    /// Their chat's id; empty for a new chat that got none.
    thread_id: String,
    server: String,
    /// `[{text, images}]`, as omp has them.
    messages: Vec<Value>,
    /// What stands over the box they come into, or over this window's when no window shows their chat; empty for nothing.
    said: String,
    elsewhere: String,
}

impl GivenBack {
    /// Quietly, to a chat the server has.
    fn of(shared: &Shared, thread_id: &str, messages: Vec<Value>) -> GivenBack {
        let (said, elsewhere) = (String::new(), String::new());
        GivenBack { thread_id: thread_id.to_owned(), server: shared.server.lock().unwrap().clone(), messages, said, elsewhere }
    }

    /// Into this session's box, when it shows their chat; else they are the caller's again.
    fn into_box(self, mut session: Pin<&mut qobject::Session>) -> Option<GivenBack> {
        if session.chat_id().to_string() != self.thread_id {
            return Some(self);
        }
        if !self.said.is_empty() {
            session.as_mut().set_chat_problem(QString::from(self.said.as_str()));
        }
        session.restored(QString::from(json!(given_back(&self.messages)).to_string().as_str()));
        None
    }

    /// Into the box of the chat as it shows next, also after a restart (`back_for_box`).
    fn wait(self) {
        let starts = self.thread_id.is_empty();
        for message in self.messages {
            UNSENT.keep_back(Unsent {
                send_id: follow::new_send_id(),
                server: self.server.clone(),
                chat: if starts { new_chat_name() } else { self.thread_id.clone() },
                starts,
                folder: String::new(),
                text: message["text"].as_str().unwrap_or_default().to_owned(),
                images: message["images"].as_array().cloned().unwrap_or_default(),
                at: now().max(0) as u64,
                after: omp_core::sending::copy_after(None, false, now()),
            });
        }
        keep_unsent();
    }

    /// Into the box of the window that shows their chat, the one `qt` is of first; else to where they wait for it.
    fn to_box(self, qt: &Qt) {
        let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| self.to_box_from(session));
    }

    /// `to_box`, in the window's own thread.
    fn to_box_from(self, mut session: Pin<&mut qobject::Session>) {
        let Some(back) = self.into_box(session.as_mut()) else { return };
        if !back.elsewhere.is_empty() {
            session.set_chat_problem(QString::from(back.elsewhere.as_str()));
        }
        let shows = |shared: &Weak<Shared>| shared.upgrade().is_some_and(|shared| shared.chat_id().as_ref() == Some(&back.thread_id));
        let other = SESSIONS.lock().unwrap().iter().find(|(_, shared)| shows(shared)).map(|(qt, _)| qt.clone());
        match other {
            Some(other) => {
                let _ = other.on_window(move |session: Pin<&mut qobject::Session>| {
                    if let Some(back) = back.into_box(session) {
                        back.wait();
                    }
                });
            }
            None => back.wait(),
        }
    }
}

/// Whether `other` is this server too: this computer's own has another address each time it starts.
fn same_server(server: &str) -> impl Fn(&str) -> bool + '_ {
    move |other| other == server || (local::is_local_origin(other) && local::is_local_origin(server))
}

/// What a Stop took out of omp's queue: answers the person's own messages, for their box. The notices among them wait for
/// the chat's next reply (`send_notices`).
fn after_stop(shared: &Shared, thread_id: &str, messages: Vec<Value>) -> Vec<Value> {
    let is_notice = |message: &Value| message["text"].as_str().is_some_and(|text| omp_core::notices::split_app_notice(text).is_some());
    let (notices, own): (Vec<Value>, Vec<Value>) = messages.into_iter().partition(is_notice);
    let server = shared.server.lock().unwrap().clone();
    for notice in &notices {
        UNSENT.wait_for_reply(Unsent {
            send_id: follow::new_send_id(),
            server: server.clone(),
            chat: thread_id.to_owned(),
            starts: false,
            folder: String::new(),
            text: notice["text"].as_str().unwrap_or_default().to_owned(),
            images: notice["images"].as_array().cloned().unwrap_or_default(),
            at: now().max(0) as u64,
            after: omp_core::sending::copy_after(None, false, now()),
        });
    }
    if !notices.is_empty() {
        keep_unsent();
    }
    own
}

/// A reply of the chat began, whoever asked for it: the notices that waited for one go into it.
fn send_notices(qt: &Qt, shared: &Arc<Shared>, thread_id: &str, file: Option<&str>) {
    let server = shared.server.lock().unwrap().clone();
    let notices = UNSENT.take_waiting(same_server(&server), thread_id);
    if notices.is_empty() {
        return;
    }
    let show = |qt: &Qt| {
        let _ = qt.on_window(|session: Pin<&mut qobject::Session>| session.show_queue());
    };
    show(qt);
    for notice in notices {
        let (qt, shared, file) = (qt.clone(), Arc::clone(shared), file.map(str::to_owned));
        let (server, thread_id) = (server.clone(), thread_id.to_owned());
        in_order(&server.clone(), &thread_id.clone(), async move {
            let Unsent { send_id, text, images, .. } = &notice;
            // No `Sending` of the person's stands for it.
            let id = shared.next_sending.fetch_add(1, Ordering::SeqCst) + 1;
            let sending = send_once(&shared, &server, &thread_id, file.as_deref(), id, send_id, text, images, follow::Delivery::Steer);
            // Taken by a Stop, it waits for the next reply again.
            let Some(sent) = unless_stopped(send_id, sending).await else { return show(&qt) };
            UNSENT.done(send_id);
            if sent.is_err() {
                // It waits for the reply after this one.
                UNSENT.wait_for_reply(notice);
                show(&qt);
            }
            keep_unsent();
        });
    }
}

/// What waits for the box of a chat (empty: a new one's) that shows now, as `restored` gives it.
fn back_for_box(server: &str, thread_id: &str) -> Option<String> {
    let back = UNSENT.back_for(same_server(server), Some(thread_id).filter(|id| !id.is_empty()));
    if back.is_empty() {
        return None;
    }
    keep_unsent();
    let messages: Vec<Value> = back.iter().map(|one| json!({ "text": one.text, "images": one.images })).collect();
    Some(json!(given_back(&messages)).to_string())
}

/// Says why something pressed in a chat did not happen, over its box, while it is still the one shown.
fn say_in_chat(qt: &Qt, shared: &Shared, chats: &Arc<AtomicU64>, thread_id: &str, problem: String) {
    change_chat(qt, shared, chats, thread_id, vec![ChatChange::Problem(problem)]);
}

/// Changes what the window shows of the chat `thread_id`, while it is still the one shown: also after the link was lost
/// and the chat followed again, which gives it another number (`apply_chat`'s `mine`).
fn change_chat(qt: &Qt, shared: &Shared, chats: &Arc<AtomicU64>, thread_id: &str, changes: Vec<ChatChange>) {
    let mine = chats.load(Ordering::SeqCst);
    if shared.chat_id().as_deref() == Some(thread_id) {
        apply_chat(qt, chats, mine, changes);
    }
}

/// How long something pressed while the link is away waits for the next one.
const ACT_WITHIN: Duration = Duration::from_secs(30);

/// The link to ask something of the chat `thread_id` over (another model, Approve, a `!` command): the one there is, else
/// the next one, once the chat is open over it. Why not, when none comes `within`: presses did nothing and said nothing
/// while the link was away (Dec 23).
async fn link_for(shared: &Shared, thread_id: &str, within: Duration) -> Result<Arc<Connection>, String> {
    let since = std::time::Instant::now();
    loop {
        if let Some(connection) = shared.connection().filter(|connection| connection.ended().is_none()) {
            let chat = shared.chat.lock().unwrap();
            // The window shows another one since: the server says whether it still has this one.
            if chat.as_ref().is_none_or(|chat| chat.thread_id != thread_id || chat.is_open_over(&connection)) {
                return Ok(Arc::clone(&connection));
            }
        }
        if since.elapsed() >= within || shared.closed.load(Ordering::SeqCst) {
            return Err("not connected.".to_owned());
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// Takes a message out of omp's queue and puts it back into the box, with what the box holds.
async fn take_back(qt: &Qt, shared: &Arc<Shared>, thread_id: &str, message: &str, wanted: WantedBack) {
    let WantedBack { queue, chats, .. } = wanted;
    let taken = match link_for(shared, thread_id, ACT_WITHIN).await {
        Ok(connection) => follow::take_queued(&connection, thread_id, message, &queue).await.map_err(|error| error.to_string()),
        Err(why) => Err(why),
    };
    match taken {
        Ok(Some(message)) => GivenBack::of(shared, thread_id, vec![message]).to_box(qt),
        // omp delivered it meanwhile: nothing to take back.
        Ok(None) => {}
        Err(why) => say_in_chat(qt, shared, &chats, thread_id, format!("Not taken back: {why}")),
    }
}

/// Sends the messages nobody sends any more, each chat's in their order: those of a new chat left before it was open, of a
/// window that closed, and of an earlier run of the app. The chat is opened for them beside what the window shows, and let
/// go again. Until this window's link ends.
async fn send_left(qt: Qt, shared: Arc<Shared>, generation: Arc<AtomicU64>, mine: u64, connection: Arc<Connection>) {
    let server = shared.server.lock().unwrap().clone();
    while generation.load(Ordering::SeqCst) == mine && connection.ended().is_none() {
        let told = UNSENT.left();
        for messages in UNSENT.take_left(same_server(&server)) {
            let into = messages[0].chat.clone();
            in_order(&server, &into, send_apart(qt.clone(), Arc::clone(&shared), server.clone(), Arc::clone(&connection), messages));
        }
        let _ = tokio::time::timeout(Duration::from_secs(5), told).await;
    }
}

/// Sends one chat's messages (`send_left`).
async fn send_apart(qt: Qt, shared: Arc<Shared>, server: String, connection: Arc<Connection>, messages: Vec<Unsent>) {
    let old = now().max(0) as u64;
    let shows = |thread_id: &str| shared.chat.lock().unwrap().as_ref().is_some_and(|chat| chat.thread_id == thread_id);
    let mut thread_id = messages[0].thread_id().unwrap_or_default().to_owned();
    let mut file = shared.list.lock().unwrap().chat_file(&thread_id).map(str::to_owned);
    let mut held = ChatState::new(now);
    // Opened here, it is let go here. One this window shows opens by itself, unless the server has it no more.
    let mut opened = false;
    let mut failure = None;
    if thread_id.is_empty() || !shows(&thread_id) || messages[0].starts {
        let known = if thread_id.is_empty() {
            None
        } else {
            match follow::open(&connection, &thread_id, file.as_deref(), &mut held, |_| {}, &OlderAsked::default()).await {
                // A new chat nothing was said in is gone with the window that opened it.
                Err(CallError::App(error)) if error.code == "not_found" && messages[0].starts => None,
                other => Some(other),
            }
        };
        match match known {
            Some(open) => open,
            None => {
                // One written before the server had named the folder goes into the one it named since.
                let mut folder = messages[0].folder.clone();
                if folder.is_empty() {
                    let mut known = shared.folder.subscribe();
                    folder = known.wait_for(|folder| !folder.is_empty()).await.map(|folder| folder.clone()).unwrap_or_default();
                }
                match follow::open_new(&connection, &folder).await {
                    Ok(new) => follow::follow_with_cards(&connection, &new.thread_id).await.map(|()| new),
                    Err(error) => Err(error),
                }
            }
        } {
            Ok(followed) => {
                opened = true;
                thread_id = followed.thread_id;
                file = followed.session_file.or(file);
                place::new_chat_has_id(&messages[0], &thread_id, file.as_deref());
                UNSENT.named(&messages[0].chat, &thread_id);
                // Kept under its id before anything is sent: the app closed meanwhile sent it into another new chat at its
                // next start.
                keep_unsent();
            }
            Err(CallError::Ended(_)) => {
                for message in &messages {
                    UNSENT.leave_message(&message.send_id);
                }
                return;
            }
            Err(error) => failure = Some(error.to_string()),
        }
    }
    let mut found = Vec::new();
    for message in messages {
        // Stop took it (`Session::stop`).
        if !UNSENT.is_going(&message.send_id) {
            continue;
        }
        let (id, late) = (shared.next_sending.fetch_add(1, Ordering::SeqCst) + 1, old.saturating_sub(message.at) > unsent::KEPT_FOR_MS);
        // The server had it, only its answer was lost.
        let after = omp_core::sending::after_copies(&found, &message.text, message.after);
        let copy = held.copy_of(&message.text, message.images.len(), after);
        found.extend(copy.map(|at| (message.text.clone(), at)));
        let there = copy.is_some();
        if !there {
            let (text, images) = (message.text.clone(), message.images.clone());
            let shown = on_its_way(id, &message.send_id, &thread_id, &text, &images, message.at as i64, message.after, None, false);
            shared.sending.lock().unwrap().push(shown);
            let _ = qt.on_window(|session: Pin<&mut qobject::Session>| session.show_rows());
        }
        let why = failure.clone().or_else(|| late.then(|| "it waited for a day".to_owned()));
        if there || why.is_some() {
            UNSENT.done(&message.send_id);
            take_off(&qt, &shared, id, why);
            continue;
        }
        let Unsent { send_id, chat, text, images, .. } = message;
        let going = Message { id, send_id, chat, text, images, delivery: follow::Delivery::Prompt };
        send_going(qt.clone(), Arc::clone(&shared), server.clone(), thread_id.clone(), file.clone(), going).await;
    }
    keep_unsent();
    if opened && !shows(&thread_id) {
        follow::close(&connection, &thread_id).await;
    }
}

/// Tells the open chat something, when it is still the one meant.
fn tell_chat(shared: &Shared, thread_id: &str, command: Command) {
    if let Some(chat) = shared.chat.lock().unwrap().as_ref().filter(|chat| chat.thread_id == thread_id) {
        let _ = chat.commands.send(command);
    }
}

/// The messages on their way that the chat holds now are drawn from it (a window read after the link came back).
fn settle_sending(shared: &Shared, thread_id: &str, state: &ChatState) {
    land(shared, |all| omp_core::sending::settle(all, thread_id, state));
}

/// What `pick` takes out of the messages on their way goes from the window with its chat's next rows.
fn land(shared: &Shared, pick: impl FnOnce(&mut Vec<Sending>) -> Vec<Sending>) {
    let mut all = shared.sending.lock().unwrap();
    let mut picked = pick(&mut all);
    shared.landed.lock().unwrap().append(&mut picked);
}

/// The chat's rows, drawn in place of its messages that landed.
fn rows_change(shared: &Shared, thread_id: &str, state: &ChatState, keys: &mut HashMap<String, String>) -> ChatChange {
    let landed = shared.landed.lock().unwrap().iter().filter(|one| one.thread_id == thread_id).map(|one| one.id).collect();
    ChatChange::Rows(rows_json(state, keys, shared.grouping()), landed)
}

/// A message is no longer on its way: with `failure`, why, it comes back into its chat's box, its pictures with it.
fn take_off(qt: &Qt, shared: &Arc<Shared>, id: u64, failure: Option<String>) {
    let Some(sending) = ({
        let mut all = shared.sending.lock().unwrap();
        all.iter().position(|sending| sending.id == id).map(|at| all.remove(at))
    }) else {
        return;
    };
    let _ = qt.on_window(move |mut session: Pin<&mut qobject::Session>| {
        session.as_mut().show_rows();
        session.show_queue();
    });
    let Some(failure) = failure else { return };
    let why = failure.trim_end_matches('.');
    let message = json!({ "text": sending.text, "images": sending.images });
    let back = GivenBack {
        said: format!("Not sent: {why}. Your message is back in the box."),
        elsewhere: format!("A message to another chat was not sent: {why}. It is back in that chat's box."),
        ..GivenBack::of(shared, &sending.thread_id, vec![message])
    };
    back.to_box(qt);
}

/// Tells the server of a send (`Connection::note_send`), once the link is back when it is down now.
fn note_send(shared: &Arc<Shared>, kind: &str, started: std::time::Instant, lost: Option<SendLost>) {
    let ms = started.elapsed().as_millis() as u64;
    // The person waits on a send as on anything else: a slow or lost one is told with what the app did meanwhile.
    told_wait(&format!("send: {kind}{}", lost.map(|why| format!(" ({})", why.words())).unwrap_or_default()), ms, "");
    let up = |shared: &Shared| shared.connection().filter(|connection| connection.ended().is_none());
    if let Some(connection) = up(shared) {
        return connection.note_send(kind, ms, lost);
    }
    let (shared, kind) = (Arc::clone(shared), kind.to_owned());
    runtime().spawn(async move {
        for _ in 0..360 {
            tokio::time::sleep(Duration::from_secs(5)).await;
            if let Some(connection) = up(&shared) {
                return connection.note_send(&kind, ms, lost);
            }
        }
    });
}

/// The file of a part recorded by voice, by the address QML has; none for any other place.
fn voice_part(address: &QString) -> Option<PathBuf> {
    let address = address.to_string();
    let path = PathBuf::from(address.strip_prefix("file://").unwrap_or(&address));
    voice::dir().filter(|dir| voice::is_part(dir, &path)).map(|_| path)
}

/// The pictures of the message boxes on their way to each server, whichever window's box they are in.
static PICTURES_AHEAD: LazyLock<Mutex<HashMap<String, Arc<PicturesAhead>>>> = LazyLock::new(Mutex::default);

fn pictures_ahead(server: &str) -> Arc<PicturesAhead> {
    Arc::clone(PICTURES_AHEAD.lock().unwrap().entry(one_name(server).to_owned()).or_default())
}

/// A picture is in a message box: it goes up from now on, a heavy one as its light copy (`pictures_ahead.rs`).
fn start_picture(shared: &Arc<Shared>, mime: &str, data: &str) {
    let server = shared.server.lock().unwrap().clone();
    let light = pictures_ahead::heavy(mime, data).then(|| {
        let data = data.to_owned();
        async move { tokio::task::spawn_blocking(move || attachments::copy_of(&data)).await.ok().flatten() }
    });
    let takes = shared.connection().is_some_and(|connection| connection.has_capability(pictures_ahead::CAPABILITY));
    let part = takes.then(|| {
        let (shared, server) = (Arc::clone(shared), server.clone());
        move |args: Value| {
            let (shared, server) = (Arc::clone(&shared), server.clone());
            async move {
                if left_server(&shared, &server) {
                    return None;
                }
                let answer = ask(&shared, pictures_ahead::PORT, "part", args).await.ok()?;
                answer["whole"].as_bool()
            }
        }
    });
    if let Some(way) = pictures_ahead(&server).start(data, light, part) {
        runtime().spawn(way);
    }
}

/// Whether the server has let go of a picture a message names (it was replaced meanwhile).
fn picture_gone(answer: &Result<Value, CallError>) -> bool {
    matches!(answer, Err(CallError::App(error)) if error.details.get("notFoundReason").is_some_and(|why| why == "picture_gone"))
}

/// Sends a message to a chat, once (`once`); `id` is its `Sending`'s. Its pictures go by name when they went ahead.
async fn send_once(
    shared: &Arc<Shared>,
    server: &str,
    thread_id: &str,
    file: Option<&str>,
    id: u64,
    send_id: &str,
    text: &str,
    images: &[Value],
    delivery: follow::Delivery,
) -> Result<Value, String> {
    let ahead = pictures_ahead(server);
    let ready = ahead.ready(images).await;
    let sized = ready.as_ref().map(|ready| pictures_ahead::with_sizes(text, &ready.sizes));
    if let (Some(ready), Some(text)) = (ready.as_ref().filter(|ready| ready.lighter()), &sized) {
        // The chat's copy of it is known by what went.
        if let Some(sending) = shared.sending.lock().unwrap().iter_mut().find(|sending| sending.id == id) {
            sending.text.clone_from(text);
            sending.images.clone_from(&ready.inside);
        }
        UNSENT.goes_with(send_id, text, &ready.inside);
        keep_unsent();
    }
    let text = sized.as_deref().unwrap_or(text);
    let (named, inside) = ready.as_ref().map_or((images, images), |ready| (&ready.named[..], &ready.inside[..]));
    let gone = &AtomicBool::new(false);
    let ended = &AtomicBool::new(false);
    let shows = || shared.chat.lock().unwrap().as_ref().is_some_and(|chat| chat.thread_id == thread_id);
    // Opened for the message alone, over this link: it is let go again behind it.
    let beside = &Mutex::new(None::<Arc<Connection>>);
    let (shows, message_id) = (&shows, send_id);
    let sent = once(shared, server, "chat message", "host.send-once", Some(send_id), |connection, send_id| async move {
        // Its omp ended as it took the message, and the chat it is in again holds it (`settle_sending`).
        if ended.load(Ordering::SeqCst) && !shared.sending.lock().unwrap().iter().any(|sending| sending.id == id) {
            return Ok(Value::Null);
        }
        if !UNSENT.goes_out(message_id) {
            // A Stop took it: this ends here (`unless_stopped`).
            std::future::pending::<()>().await;
        }
        let goes = if gone.load(Ordering::SeqCst) { inside } else { named };
        let mut answer = follow::send(&connection, thread_id, text, goes, delivery, send_id.as_deref()).await;
        if picture_gone(&answer) && !gone.swap(true, Ordering::SeqCst) {
            answer = follow::send(&connection, thread_id, text, inside, delivery, send_id.as_deref()).await;
        }
        if matches!(answer, Err(CallError::App(_))) {
            UNSENT.turned_down(message_id);
        }
        match answer {
            // The chat's omp ended before it answered (the server started again, an update, a crash): as the web's, the
            // chat opens again, which starts its omp, and the message goes then.
            Err(CallError::App(mut error)) if error.code == "omp_exited" => {
                if !ended.swap(true, Ordering::SeqCst) {
                    tell_chat(shared, thread_id, Command::OpenAgain);
                }
                error.code = "not_found".to_owned();
                Err(CallError::App(error))
            }
            // The window shows another chat by now and let this one go: it opens beside that, and `once` sends again.
            Err(CallError::App(error)) if error.code == "not_found" && !shows() => {
                let opened = follow::open(&connection, thread_id, file, &mut ChatState::new(now), |_| {}, &OlderAsked::default()).await;
                if matches!(&opened, Err(CallError::Ended(_))) {
                    return Err(CallError::App(error));
                }
                opened?;
                *beside.lock().unwrap() = Some(connection);
                Err(CallError::App(error))
            }
            answer => answer,
        }
    })
    .await;
    let opened = beside.lock().unwrap().take();
    if let Some(connection) = opened.filter(|_| !shows()) {
        follow::close(&connection, thread_id).await;
    }
    if sent.is_ok() {
        ahead.forget(images);
    }
    sent.map(|(answer, _)| answer)
}

/// A Workbench post (a thread opened, a message or an answer in one), once (`once`): the answer and the link it came by.
/// `inside`: the same with its pictures in it, when `args` names some that went ahead.
async fn post_once(
    shared: &Arc<Shared>,
    method: &str,
    args: Value,
    inside: Option<Value>,
    known_id: Option<&str>,
) -> Result<(Value, Arc<Connection>), String> {
    let kind = match method {
        "open" => "workbench thread",
        "answer" => "workbench answer",
        "putAway" => "question put away",
        _ => "workbench reply",
    };
    let (args, inside) = (&args, inside.as_ref());
    let gone = &AtomicBool::new(false);
    let server = shared.server.lock().unwrap().clone();
    once(shared, &server, kind, "host.threads-send-once", known_id, |connection, send_id| async move {
        // An answer names its question; only a thread and a message take an id.
        let send_id = send_id.filter(|_| matches!(method, "open" | "message"));
        let with_id = |args: &Value| {
            let mut args = args.clone();
            if let Some(id) = &send_id {
                args["sendId"] = json!(id);
            }
            args
        };
        let goes = inside.filter(|_| gone.load(Ordering::SeqCst)).unwrap_or(args);
        let answer = connection.call(threads::PORT, method, with_id(goes)).await;
        match inside.filter(|_| picture_gone(&answer) && !gone.swap(true, Ordering::SeqCst)) {
            Some(inside) => connection.call(threads::PORT, method, with_id(inside)).await,
            None => answer,
        }
    })
    .await
}

/// What the server last answered to the pages' questions, on this computer.
static ANSWERS: LazyLock<answers::Answers> =
    LazyLock::new(|| answers::Answers::in_dir(omp_core::kept::state_file("answers"), KEPT_SHAPE));

static ON_THEIR_WAY: LazyLock<OnTheirWay> = LazyLock::new(OnTheirWay::default);

/// The shape of what is kept there: the server's answers, and what the app shows from them. Raised when one of them changes
/// in a way the app could not read. (The app's version stood here, so each update began with an empty window: no chats, no
/// threads and no menus until the server had answered, 5 s on a slow line, Dec 23.)
const KEPT_SHAPE: &str = "1";

/// Each chat's folder as the list told it last, for every window: one beside the first follows its own chat only and reads
/// no list. It took the folder the app starts in for its chat's, and none at all before its link was up, so that what was
/// kept of the chat's commands and files was not found after a start.
static FOLDERS: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Mutex::default);

/// The link to ask `server` over (empty: whichever comes first): the one there is, or after `lost` the next one the app
/// makes; none once `since` is too long ago, or the window shows another server. A setting saved as the link dropped went
/// to the server chosen since.
async fn next_link(
    shared: &Shared,
    server: &str,
    lost: Option<&Arc<Connection>>,
    since: std::time::Instant,
) -> Option<Arc<Connection>> {
    loop {
        let shown = shared.server.lock().unwrap().clone();
        let same = server.is_empty() || shown == server || (local::is_local_origin(&shown) && local::is_local_origin(server));
        if !same {
            return None;
        }
        if let Some(connection) = shared.connection() {
            if connection.ended().is_none() && lost.is_none_or(|gone| !Arc::ptr_eq(gone, &connection)) {
                return Some(connection);
            }
        }
        // A window that closed gets no other: what it had asked last held all that the window knew for half an hour more.
        if since.elapsed() >= follow::SEND_WITHIN || shared.closed.load(Ordering::SeqCst) {
            return None;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// Why something done to a file did not happen, after "Could not …: ".
const NO_LINK: &str = "the app's server is not connected";

/// How long a Stop waits for its link: one that got through later would stop a reply begun since.
const STOP_WITHIN: Duration = Duration::from_secs(60);

/// Asks the server. What may be asked twice (`again.rs`) waits for a link and goes again when that was lost before the
/// answer: a page that was loading as the link dropped fills in once it is back. Anything else needs the link now.
async fn ask(shared: &Shared, port: &str, method: &str, args: Value) -> Result<Value, CallError> {
    let of_chat = (port == "A0.chatSession" && method == "request").then(|| args["method"].as_str()).flatten();
    let again = again::asked_again(port, method, of_chat);
    let started = std::time::Instant::now();
    let asked_at = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs_f64() * 1_000.0;
    let server = shared.server.lock().unwrap().clone();
    let mut lost: Option<Arc<Connection>> = None;
    let mut not_open = 0;
    loop {
        let connection = if again {
            next_link(shared, &server, lost.as_ref(), started).await
        } else {
            shared.connection().filter(|connection| connection.ended().is_none())
        };
        let Some(connection) = connection else {
            return Err(CallError::Ended(Ended::Lost("The app is not connected to its server.".to_owned())));
        };
        match connection.call(port, method, args.clone()).await {
            Ok(answer) => return Ok(answer),
            Err(CallError::Ended(_)) if again => lost = Some(connection),
            // "Not queued" of a task that was, and the second press, left two of it.
            Err(CallError::Ended(_)) if again::adds_task(port, method) => {
                let listed = Box::pin(ask(shared, "A0.tasks", "list", json!({}))).await?;
                if let Some(id) = again::queued_task(&listed, &args, asked_at) {
                    return Ok(json!({ "id": id }));
                }
            }
            Err(CallError::App(error)) if error.code == "not_found" => {
                if lost.is_some() && again::gone_is_done(port, method) {
                    return Ok(Value::Null);
                }
                // A link just made opens its chat beside this: the server knows the chat in a moment.
                if of_chat.is_none() || !again || not_open == 20 {
                    return Err(CallError::App(error));
                }
                not_open += 1;
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
            Err(failure) => return Err(failure),
        }
    }
}

/// A step of writing a file (`upload::write_file`), asked again over the next link while its answer is lost with the line,
/// until `stop`.
async fn files_step(
    shared: &Shared,
    server: &str,
    method: &'static str,
    args: Value,
    stop: impl Fn() -> bool,
) -> Result<Value, CallError> {
    let since = std::time::Instant::now();
    let mut lost: Option<Arc<Connection>> = None;
    let stopped = async {
        while !stop() && !shared.closed.load(Ordering::SeqCst) {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    };
    tokio::pin!(stopped);
    for _ in 0..follow::SEND_TRIES {
        let link = tokio::select! {
            link = next_link(shared, server, lost.as_ref(), since) => link,
            () = &mut stopped => None,
        };
        let Some(connection) = link else { break };
        match connection.call(files::WORKSPACE_FILES, method, args.clone()).await {
            Err(CallError::Ended(_)) => lost = Some(connection),
            answered => return answered,
        }
    }
    Err(CallError::Ended(Ended::Lost(NO_LINK.to_owned())))
}

/// What the window's own panels were shown last, kept as the pages' answers are, under names of their own.
#[derive(Clone)]
struct LastShown {
    server: String,
}

impl LastShown {
    fn get(&self, name: &str) -> Option<QString> {
        ANSWERS.last(&self.named(name)).map(|last| QString::from(&*last))
    }

    fn value(&self, name: &str) -> Option<Value> {
        serde_json::from_str(&ANSWERS.last(&self.named(name))?).ok()
    }

    /// Keeps `shown` unless it only says why nothing could be read.
    fn keep(&self, name: &str, shown: &Value) {
        if shown["problem"].is_null() {
            ANSWERS.keep(&self.named(name), &shown.to_string());
        }
    }

    fn named(&self, name: &str) -> String {
        format!("{}\n{name}\n", self.server)
    }
}

/// The name an open chat's panel is kept under.
fn panel_shown(panel: Panel, thread_id: &str) -> String {
    match panel {
        Panel::Usage => format!("usage {thread_id}"),
        Panel::Jobs => format!("jobs {thread_id}"),
        Panel::Helpers => format!("helpers {thread_id}"),
    }
}

/// The name the files a bare `@` lists in a folder are kept under.
fn mention_files(folder: &str) -> String {
    format!("mention files {folder}")
}

/// Asks the server something whose last answer is kept (`answers.rs`), and keeps the new one.
async fn ask_keeping(
    shared: &Shared,
    server: &str,
    port: &str,
    method: &str,
    args: Value,
) -> Result<Value, CallError> {
    let question = answers::question(server, port, method, &args);
    let answer = ask(shared, port, method, args).await?;
    if let Some(question) = question {
        ANSWERS.keep(&question, &answer.to_string());
    }
    Ok(answer)
}

/// The last answer to it, for a panel that opens.
fn last_answer(server: &str, port: &str, method: &str, args: &Value) -> Option<Value> {
    let last = ANSWERS.last(&answers::question(server, port, method, args)?)?;
    serde_json::from_str(&last).ok()
}

impl Shared {
    /// Something else lies over the open chat.
    fn hides_chat(&self) -> bool {
        self.covered.load(Ordering::SeqCst) || self.file_over.load(Ordering::SeqCst)
    }

    fn connection(&self) -> Option<Arc<Connection>> {
        self.connection.lock().unwrap().clone()
    }

    fn last_shown(&self) -> LastShown {
        LastShown { server: self.server.lock().unwrap().clone() }
    }

    /// The settings page's scope is no longer followed: it closed, or shows another.
    fn stop_following_config(&self) {
        if let Some(kept) = self.config_follow.lock().unwrap().take() {
            kept.task.abort();
            if let Some(connection) = self.connection() {
                connection.unsubscribe(&kept.stream);
            }
        }
    }

    /// The chat in the window; none for a new one that has no id yet.
    fn chat_id(&self) -> Option<String> {
        self.chat.lock().unwrap().as_ref().map(|chat| chat.thread_id.clone()).filter(|id| !id.is_empty())
    }

    /// The open chat's folder, or where a new chat starts. One opened before the chat list was read (the app's start)
    /// did not know its folder: it is the list's once that is here.
    fn chat_folder(&self) -> String {
        let opened = self.chat.lock().unwrap().as_ref().map(|chat| (chat.thread_id.clone(), chat.folder.clone()));
        match opened {
            Some((_, folder)) if !folder.is_empty() => folder,
            Some((id, _)) => self.folder_of(&id),
            None => self.folder.borrow().clone(),
        }
    }

    /// The folder of a chat, as the list says or said last; the one shown for a chat it has not named. Empty only before
    /// the server was ever reached.
    fn folder_of(&self, id: &str) -> String {
        let listed = self.list.lock().unwrap().chat_folder(id).map(str::to_owned);
        if let Some(folder) = listed.or_else(|| FOLDERS.lock().unwrap().get(id).cloned()) {
            return folder;
        }
        let shown = self.folder.borrow().clone();
        let kept = self.last_shown().value(CHATS_SHOWN).unwrap_or(Value::Null);
        kept["folders"][id].as_str().map(str::to_owned)
            .unwrap_or_else(|| if shown.is_empty() { kept["folder"].as_str().unwrap_or_default().to_owned() } else { shown })
    }

    /// Whether the open chat's tool runs are drawn as groups.
    fn grouping(&self) -> bool {
        !self.ungrouped.load(Ordering::SeqCst)
    }
}

#[derive(Default)]
pub struct SessionRust {
    state: QString,
    server: QString,
    problem: QString,
    chats: QString,
    chat_list: QString,
    folded_sections: QString,
    helpers: QString,
    unfolded_helpers: QString,
    agent_log: QString,
    folder: QString,
    chat_id: QString,
    transcript: QString,
    /// The open chat's rows (JSON) without the messages on their way into it, which `transcript` has too (`show_rows`).
    rows: String,
    /// What omp has queued in the open chat (`follow::queue_of`), without the messages on their way there, which `queue`
    /// has too (`show_queue`).
    omp_queue: Value,
    chat_state: QString,
    fresh: bool,
    chat_problem: QString,
    working: bool,
    has_older: bool,
    loading_older: bool,
    chat_action: QString,
    asks: QString,
    model: QString,
    thinking: QString,
    model_menu: QString,
    levels: QString,
    role: QString,
    roles: QString,
    proposal: QString,
    plan_content: QString,
    plan_problem: QString,
    widgets: QString,
    plan: QString,
    threads: QString,
    thread_ids: QString,
    thread_etas: QString,
    sign_in_ends: QString,
    thread_shares: QString,
    question_types: QString,
    question_clocks: QString,
    agents: QString,
    presses: QString,
    threads_waiting: i32,
    thread: QString,
    dashboard_thread: QString,
    round_thread: QString,
    answers_going: QString,
    threads_problem: QString,
    meaning: QString,
    reading_older: bool,
    local_available: bool,
    another: bool,
    pairing_requests: QString,
    ask_digits: QString,
    access_tray: QString,
    inbox: QString,
    place: QString,
    machines: QString,
    machines_problem: QString,
    look: QString,
    look_scope: QString,
    app_version: QString,
    app_update: QString,
    update_problem: QString,
    other_mark: QString,
    app_update_progress: QString,
    server_updates: QString,
    server_update_progress: QString,
    attachments: QString,
    commands: QString,
    found_files: QString,
    queue: QString,
    viewed_file: QString,
    viewed_colours: QString,
    viewed_parts: QString,
    /// The table or notebook on the screen.
    preview: Option<Preview>,
    chat_status: QString,
    chat_details: QString,
    goal_problem: QString,
    chat_jobs: QString,
    job_detail: QString,
    pause_all_said: QString,
    chat_usage: QString,
    whole_chat: QString,
    usage_limits: QString,
    secrets: QString,
    speech_settings: QString,
    server_can: QStringList,
    usage_parts: QString,
    usage_said: QString,
    side_questions: QString,
    shares: QString,
    shares_said: QString,
    config: QString,
    config_said: QString,
    // Folder menu.
    server_home: QString,
    folder_notice: QString,
    chat_folder: QString,
    relay_carrying: QString,
    relay_problem: QString,
    // Browser panel stream state.
    browser_frame: QString,
    browser_followers: std::collections::HashSet<String>,
    browser_changed_generation: Arc<AtomicU64>,
    browser_frame_generation: Arc<AtomicU64>,
    browser_tab: Mutex<Option<String>>,
    /// Each start, pairing or forget takes a new number; work of an older one stops at its next step.
    generation: Arc<AtomicU64>,
    /// Each chat opened takes a new number: an older chat's late rows are dropped.
    chat_generation: Arc<AtomicU64>,
    /// How often plan mode was pressed: only the last one's answer shows.
    plan_presses: Arc<AtomicU64>,
    /// Each file opened in the viewer takes a new number: an older file's late read is dropped.
    file_generation: Arc<AtomicU64>,
    /// Which side panels follow the chat's status hub stream (on a server with `host.status`).
    chat_hub: Arc<Mutex<ChatHub>>,
    /// The job whose output is being read: the panel asks every second, and on a slow link the reads piled up.
    job_asked: Arc<Mutex<Option<String>>>,
    shared: Arc<Shared>,
    stand: place::Stand,
}
impl SessionRust {
    /// Lets the server go for good, as the window closes: its chat, its link and all that follows over it. Each
    /// one that closed went on with them, so the app kept a link more for every window ever opened (Dec 23).
    fn let_go(&self) {
        let shared = Arc::clone(&self.shared);
        if shared.closed.swap(true, Ordering::SeqCst) {
            return;
        }
        SESSIONS.lock().unwrap().retain(|(_, each)| !each.ptr_eq(&Arc::downgrade(&shared)));
        self.chat_generation.fetch_add(1, Ordering::SeqCst);
        let chat = shared.chat.lock().unwrap().take();
        if let Some(chat) = chat {
            leave_messages(&shared, &chat);
            chat.task.abort();
        }
        if let Some(log) = shared.agent_log.lock().unwrap().take() {
            log.task.abort();
        }
        let written = drafts::leave_all(&shared);
        let generation = Arc::clone(&self.generation);
        runtime().spawn(async move {
            // The link brings what its boxes still hold to the server first.
            let _ = tokio::time::timeout(Duration::from_secs(5), written).await;
            // The connection loop sees that it is no longer the current one, and ends.
            generation.fetch_add(1, Ordering::SeqCst);
            let connection = shared.connection.lock().unwrap().take();
            // A log's is its window's.
            if let Some(connection) = connection.filter(|_| !shared.log_only.load(Ordering::SeqCst)) {
                connection.close();
            }
            shared.reconnect_now.notify_one();
        });
    }
}

impl Drop for SessionRust {
    fn drop(&mut self) {
        self.let_go();
    }
}

static RELAY_CARRIER: Mutex<Option<omp_core::relay_carrier::RelayCarrier>> = Mutex::new(None);

fn relay_choice_file() -> Option<PathBuf> {
    kept::state_file("browser-relay")
}

async fn carry_relay(qt: Qt, server: String, code: Option<String>, remember: bool) {
    let result = omp_core::relay_carrier::start(&server, code.as_deref(), &relay_name()).await;
    match result {
        Ok(carrier) => {
            if remember {
                if let Some(path) = relay_choice_file() {
                    kept::write(&path, &json!(server));
                }
            }
            *RELAY_CARRIER.lock().unwrap() = Some(carrier);
            let _ = qt.on_window(move |mut session: Pin<&mut qobject::Session>| {
                session.as_mut().set_relay_carrying(QString::from("on"));
                session.as_mut().set_relay_problem(QString::default());
            });
            let monitor_qt = qt.clone();
            runtime().spawn(async move {
                loop {
                    tokio::time::sleep(Duration::from_millis(500)).await;
                    let status = RELAY_CARRIER.lock().unwrap().as_ref().map(omp_core::relay_carrier::RelayCarrier::status);
                    let Some(status) = status else { break };
                    if status.starts_with("This computer's browser relay is no longer paired") {
                        if let Some(carrier) = RELAY_CARRIER.lock().unwrap().take() { carrier.stop(); }
                        let _ = monitor_qt.on_window(move |mut session: Pin<&mut qobject::Session>| {
                            session.as_mut().set_relay_carrying(QString::default());
                            session.as_mut().set_relay_problem(QString::from(status.as_str()));
                        });
                        break;
                    }
                }
            });
        }
        Err(why) => {
            let _ = qt.on_window(move |mut session: Pin<&mut qobject::Session>| {
                session.as_mut().set_relay_carrying(QString::default());
                session.as_mut().set_relay_problem(QString::from(why.as_str()));
            });
        }
    }
}

fn start_kept_relay(server: String, qt: Qt) {
    let chosen = relay_choice_file().and_then(|path| kept::read(&path).as_str().map(str::to_owned));
    if chosen.as_deref() != Some(server.as_str()) {
        return;
    }
    runtime().spawn(carry_relay(qt, server, None, false));
}

type Qt = cxx_qt::CxxQtThread<qobject::Session>;

/// Work for the window's thread, which draws nothing and hears nobody while it runs: the recording says how long that was
/// and by its function's name what for (`omp_core::recorder`).
pub trait OnWindow {
    fn on_window<F>(&self, act: F) -> Result<(), cxx_qt::ThreadingQueueError>
    where
        F: FnOnce(Pin<&mut qobject::Session>) + Send + 'static;
}

/// Shorter than this, a step says nothing: an eighth of a frame.
const DRAWN_TOLD_MS: f64 = 2.0;

impl OnWindow for Qt {
    fn on_window<F>(&self, act: F) -> Result<(), cxx_qt::ThreadingQueueError>
    where
        F: FnOnce(Pin<&mut qobject::Session>) + Send + 'static,
    {
        self.queue(move |session| {
            let began = std::time::Instant::now();
            act(session);
            let ms = began.elapsed().as_secs_f64() * 1000.0;
            if ms >= DRAWN_TOLD_MS {
                recorder::note(&format!("drew {}", drawn(std::any::type_name::<F>())), recorder::More::held(ms), began);
            }
        })
    }
}

/// What a closure drew, from its type's name: `omp_desktop::session::follow_usage_limits::{{closure}}` is `usage limits`.
fn drawn(work: &str) -> String {
    let function = work.split("::").filter(|part| !part.starts_with('{')).last().unwrap_or(work);
    let what = ["follow_", "apply_", "read_", "show_", "look_for_"].iter().find_map(|doing| function.strip_prefix(doing));
    what.unwrap_or(function).replace('_', " ")
}

/// The chat's background jobs as the Jobs panel shows them, read now.
async fn read_jobs_now(connection: &Connection, thread_id: &str) -> Value {
    match models::request(connection, thread_id, "get_jobs", json!({})).await {
        Ok(answer) => json!({ "jobs": answer["jobs"], "problem": null, "older": false }),
        // An app server that predates the job methods refuses them as unknown.
        Err(CallError::App(error)) if error.code == "invalid_args" => {
            json!({ "jobs": null, "problem": null, "older": true })
        }
        Err(error) => {
            json!({ "jobs": null, "problem": format!("Could not read the background jobs: {error}"), "older": false })
        }
    }
}

/// The chat's numbers as the Usage panel shows them, read now: omp's `/session` figures and the last reply's speed.
async fn read_usage_now(connection: &Connection, thread_id: &str) -> Value {
    let (stats, state) = tokio::join!(
        models::request(connection, thread_id, "get_session_stats", json!({})),
        models::request(connection, thread_id, "get_state", json!({}))
    );
    match (stats, state) {
        (Ok(stats), Ok(state)) => json!({ "usage": { "stats": stats, "tokensPerSecond": state["tokensPerSecond"] } }),
        (Err(error), _) | (_, Err(error)) => json!({ "problem": format!("Could not read this chat's usage: {error}") }),
    }
}

/// One change for the Qt thread to make.
enum Change {
    State(&'static str),
    Server(String),
    Problem(String),
    Folder(String),
    ServerHome(String),
    FolderNotice(String),
    ChatList { folder: String, sections: String, chats: Option<String> },
    /// Workbench's list (JSON), the thread shown (JSON), or why the list could not be read.
    Threads(ListShown),
    ThreadEtas(String),
    SignInEnds(String),
    ThreadShares(String),
    QuestionTypes(String),
    AnswersGoing(String),
    QuestionClocks(String),
    /// The agents (`AgentsResult`); null: the server has none.
    Agents(Value),
    /// The chats with helpers (`Session::helpers`).
    Helpers(String),
    Thread(Place, String),
    ThreadsProblem(String),
    /// A Workbench call's result or refusal, with its tag.
    ThreadsAnswered(String, String),
    ThreadsFailed(String, String),
    /// The search by meaning (JSON), empty for none.
    Meaning(String),
    /// A search reads the chats past the list's first page.
    ReadingOlder(bool),
    LocalAvailable(bool),
    PairingRequests(String),
    AskDigits(String),
    Machines(String),
    MachinesProblem(String),
    Look(String),
    LookScope(&'static str),
    Activity(String),
    /// An agent access call's answer or refusal, with its tag.
    AccessAnswered(String, String),
    AccessFailed(String, String),
    /// The newer release this app can update to, empty for none; why an update failed.
    AppUpdate(String),
    UpdateProblem(String),
    /// The desktop app's download (JSON), the server's updates (JSON) and its update's download (JSON); empty for none.
    AppUpdateProgress(String),
    ServerUpdates(String),
    /// What the server checks the person's words with, when it is another than known here; empty when it is not.
    OtherMark(String),
    ServerUpdateProgress(String),
    /// The accounts' usage limits (JSON, `usageLimits`).
    UsageLimits(String),
    /// omp's saved secrets (JSON, `secrets`).
    Secrets(String),
    /// Voice input's settings (JSON, `speechSettings`).
    SpeechSettings(String),
    /// What the server can do (`serverCan`).
    ServerCan(Vec<String>),
}

/// One change to the open chat's properties.
enum ChatChange {
    /// The chat is open, at first or over its next link: what was asked of its file over the lost one is asked again.
    Opened,
    Id(String),
    Folder(String),
    State(&'static str),
    Problem(String),
    /// The rows (JSON), and the messages that are drawn from them from here on (`Shared::landed`).
    Rows(String, Vec<u64>),
    Working(bool),
    HasOlder(bool),
    LoadingOlder(bool),
    Action(&'static str),
    Asks(String),
    /// The chat's model (JSON) and thinking level, from omp's state.
    Model(String, String),
    /// The live model's role and the roles (JSON), from `get_role_models`.
    Roles(String, String),
    /// The plan awaiting review (JSON), its text, or why the read failed.
    Proposal(String),
    PlanContent(String),
    PlanProblem(String),
    /// Extension widgets (JSON), as omp reports them.
    Widgets(String),
    Plan(String),
    /// Plan mode as it was before a press that was refused, and why it was.
    PlanRefused(String, String),
    /// omp's queue (JSON `{steering, followUp}`).
    Queue(Value),
    /// The working line and the toast (JSON, `chatStatus`).
    Status(String),
    /// What the side panels show (JSON, `chatDetails`).
    Details(String),
    /// What is known of the log shown (JSON, `agentLog`).
    Log(String),
    /// The side questions (JSON, `sideQuestions`).
    SideQuestions(String),
    /// Why the goal's last operation failed, or empty.
    GoalProblem(String),
}

fn apply(qt: &Qt, generation: &Arc<AtomicU64>, mine: u64, changes: Vec<Change>) {
    let current = Arc::clone(generation);
    let _ = qt.on_window(move |mut session: Pin<&mut qobject::Session>| {
        if current.load(Ordering::SeqCst) != mine {
            return;
        }
        for change in changes {
            match change {
                Change::State(state) => session.as_mut().set_state(QString::from(state)),
                Change::Server(origin) => {
                    if session.server().to_string() != origin {
                        session.as_mut().set_other_mark(QString::default());
                    }
                    session.as_mut().set_server(QString::from(origin.as_str()));
                    session.as_mut().show_last();
                }
                Change::Problem(words) => session.as_mut().set_problem(QString::from(words.as_str())),
                Change::Folder(folder) => session.as_mut().show_folder(&folder),
                Change::ServerHome(home) => session.as_mut().set_server_home(QString::from(home.as_str())),
                Change::FolderNotice(notice) => session.as_mut().set_folder_notice(QString::from(notice.as_str())),
                Change::ChatList { folder, sections, chats } => {
                    let current = session.rust().shared.folder.borrow().as_str() == folder;
                    if current {
                        session.as_mut().set_chat_list(QString::from(sections.as_str()));
                        if let Some(chats) = chats {
                            session.as_mut().set_chats(QString::from(chats.as_str()));
                        }
                    }
                }
                Change::Threads(list) => session.as_mut().show_threads(&list),
                Change::ThreadEtas(etas) => session.as_mut().set_thread_etas(QString::from(etas.as_str())),
                Change::SignInEnds(ends) => session.as_mut().set_sign_in_ends(QString::from(ends.as_str())),
                Change::ThreadShares(shares) => session.as_mut().set_thread_shares(QString::from(shares.as_str())),
                Change::QuestionTypes(types) => session.as_mut().set_question_types(QString::from(types.as_str())),
                Change::QuestionClocks(clocks) => session.as_mut().set_question_clocks(QString::from(clocks.as_str())),
                Change::Agents(agents) => {
                    session.as_mut().set_agents(QString::from(agents.to_string().as_str()));
                    session.as_mut().agents_are(&agents);
                }
                Change::Helpers(helpers) => session.as_mut().set_helpers(QString::from(helpers.as_str())),
                Change::Thread(Place::Panel, shown) => session.as_mut().set_thread(QString::from(shown.as_str())),
                Change::Thread(Place::Dashboard, shown) => session.as_mut().set_dashboard_thread(QString::from(shown.as_str())),
                Change::Thread(Place::Round, shown) => session.as_mut().set_round_thread(QString::from(shown.as_str())),
                Change::AnswersGoing(questions) => session.as_mut().set_answers_going(QString::from(questions.as_str())),
                Change::ThreadsProblem(words) => session.as_mut().set_threads_problem(QString::from(words.as_str())),
                Change::ThreadsAnswered(tag, result) => {
                    session.as_mut().threads_answered(QString::from(tag.as_str()), QString::from(result.as_str()))
                }
                Change::ThreadsFailed(tag, words) => {
                    session.as_mut().threads_failed(QString::from(tag.as_str()), QString::from(words.as_str()))
                }
                Change::Meaning(found) => session.as_mut().set_meaning(QString::from(found.as_str())),
                Change::ReadingOlder(on) => session.as_mut().set_reading_older(on),
                Change::LocalAvailable(available) => session.as_mut().set_local_available(available),
                Change::PairingRequests(list) => session.as_mut().set_pairing_requests(QString::from(list.as_str())),
                Change::AskDigits(digits) => session.as_mut().set_ask_digits(QString::from(digits.as_str())),
                Change::Machines(list) => {
                    if let Ok(shown) = serde_json::from_str(&list) {
                        session.last_shown().keep(MACHINES_SHOWN, &shown);
                    }
                    session.as_mut().set_machines(QString::from(list.as_str()));
                }
                Change::MachinesProblem(words) => session.as_mut().set_machines_problem(QString::from(words.as_str())),
                Change::Look(look) => session.as_mut().set_look(QString::from(look.as_str())),
                Change::LookScope(scope) => session.as_mut().set_look_scope(QString::from(scope)),
                Change::Activity(activity) => session.as_mut().access_activity(QString::from(activity.as_str())),
                Change::AccessAnswered(tag, result) => {
                    session.as_mut().access_answered(QString::from(tag.as_str()), QString::from(result.as_str()))
                }
                Change::AccessFailed(tag, words) => {
                    session.as_mut().access_failed(QString::from(tag.as_str()), QString::from(words.as_str()))
                }
                Change::AppUpdate(version) => session.as_mut().set_app_update(QString::from(version.as_str())),
                Change::OtherMark(mark) => session.as_mut().set_other_mark(QString::from(mark.as_str())),
                Change::UpdateProblem(words) => session.as_mut().set_update_problem(QString::from(words.as_str())),
                Change::AppUpdateProgress(json) => session.as_mut().set_app_update_progress(QString::from(json.as_str())),
                Change::ServerUpdates(json) => session.as_mut().set_server_updates(QString::from(json.as_str())),
                Change::ServerUpdateProgress(json) => {
                    session.as_mut().set_server_update_progress(QString::from(json.as_str()))
                }
                Change::UsageLimits(json) => session.as_mut().set_usage_limits(QString::from(json.as_str())),
                Change::Secrets(json) => session.as_mut().set_secrets(QString::from(json.as_str())),
                Change::SpeechSettings(json) => session.as_mut().set_speech_settings(QString::from(json.as_str())),
                Change::ServerCan(names) => {
                    session.as_mut().set_server_can(names.iter().map(|name| QString::from(name.as_str())).collect())
                }
            }
        }
    });
}

fn apply_chat(qt: &Qt, generation: &Arc<AtomicU64>, mine: u64, changes: Vec<ChatChange>) {
    let current = Arc::clone(generation);
    let _ = qt.on_window(move |mut session: Pin<&mut qobject::Session>| {
        if current.load(Ordering::SeqCst) != mine {
            return;
        }
        for change in changes {
            match change {
                ChatChange::Opened => session.as_mut().chat_opened(),
                ChatChange::Id(id) => {
                    recorder::place(&id);
                    // The messages sent into it before it had an id.
                    for sending in session.rust().shared.sending.lock().unwrap().iter_mut() {
                        if sending.thread_id.is_empty() {
                            sending.thread_id.clone_from(&id);
                        }
                    }
                    session.as_mut().set_chat_id(QString::from(id.as_str()));
                    session.as_mut().keep_draft_for(&id);
                    session.as_mut().chat_has_rows();
                }
                ChatChange::Folder(folder) => session.as_mut().set_chat_folder(QString::from(folder.as_str())),
                ChatChange::State(state) => session.as_mut().set_chat_state(QString::from(state)),
                ChatChange::Problem(words) => session.as_mut().set_chat_problem(QString::from(words.as_str())),
                ChatChange::Rows(rows, landed) => {
                    crate::applog::ffi::note_activity("chat-update");
                    let chat = session.chat_id().to_string();
                    session.rust().shared.landed.lock().unwrap().retain(|one| one.thread_id == chat && !landed.contains(&one.id));
                    session.as_mut().rust_mut().rows = rows;
                    session.as_mut().show_rows();
                }
                ChatChange::Working(working) => session.as_mut().set_working(working),
                ChatChange::HasOlder(has) => session.as_mut().set_has_older(has),
                ChatChange::LoadingOlder(loading) => session.as_mut().set_loading_older(loading),
                ChatChange::Action(action) => session.as_mut().set_chat_action(QString::from(action)),
                ChatChange::Asks(asks) => session.as_mut().set_asks(QString::from(asks.as_str())),
                ChatChange::Model(model, thinking) => {
                    session.as_mut().set_model(QString::from(model.as_str()));
                    session.as_mut().set_thinking(QString::from(thinking.as_str()));
                    keep_model_line(&session);
                }
                ChatChange::Roles(role, roles) => {
                    session.as_mut().set_role(QString::from(role.as_str()));
                    session.as_mut().set_roles(QString::from(roles.as_str()));
                    keep_model_line(&session);
                }
                ChatChange::Plan(plan) => session.as_mut().set_plan(QString::from(plan.as_str())),
                ChatChange::PlanRefused(before, why) => {
                    session.as_mut().set_plan(QString::from(before.as_str()));
                    session.as_mut().set_chat_problem(QString::from(why.as_str()));
                }
                ChatChange::Proposal(proposal) => session.as_mut().set_proposal(QString::from(proposal.as_str())),
                ChatChange::PlanContent(content) => session.as_mut().set_plan_content(QString::from(content.as_str())),
                ChatChange::PlanProblem(problem) => session.as_mut().set_plan_problem(QString::from(problem.as_str())),
                ChatChange::Widgets(widgets) => session.as_mut().set_widgets(QString::from(widgets.as_str())),
                ChatChange::Queue(queue) => {
                    session.as_mut().rust_mut().omp_queue = queue;
                    session.as_mut().show_queue();
                }
                ChatChange::Status(status) => session.as_mut().set_chat_status(QString::from(status.as_str())),
                ChatChange::Details(details) => session.as_mut().set_chat_details(QString::from(details.as_str())),
                ChatChange::Log(log) => session.as_mut().set_agent_log(QString::from(log.as_str())),
                ChatChange::SideQuestions(view) => session.as_mut().set_side_questions(QString::from(view.as_str())),
                ChatChange::GoalProblem(words) => session.as_mut().set_goal_problem(QString::from(words.as_str())),
            }
        }
    });
}

fn me() -> ClientInfo {
    ClientInfo { name: "@omp-app/desktop".into(), version: VERSION.into() }
}

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |since| since.as_millis() as i64)
}

/// The name the browser relay pairs under, as `omp-app relay` names it: "Browser relay on <hostname>" (60 at most).
fn relay_name() -> String {
    let host = std::fs::read_to_string("/etc/hostname").unwrap_or_default();
    format!("Browser relay on {}", host.trim()).chars().take(60).collect()
}

/// The name the server lists this computer under: "omp desktop on <hostname>".
fn device_name() -> String {
    let host = std::fs::read_to_string("/etc/hostname").unwrap_or_default();
    let host = host.trim();
    if host.is_empty() { "omp desktop".into() } else { format!("omp desktop on {host}") }
}

/// The list QML draws, from `listSessions`' answer: newest first, running chats marked.
fn chat_rows(listed: &Value) -> String {
    let mut rows: Vec<Value> = ["sessions", "pinned"]
        .iter()
        .flat_map(|part| listed[*part].as_array().into_iter().flatten())
        .map(|session| {
            json!({
                "id": session["id"],
                "title": title_of(session),
                "updatedAt": session["updatedAt"],
                "running": session["turn"].as_str() == Some("running"),
                "sessionFile": session["sessionFile"],
            })
        })
        .collect();
    rows.sort_by(|a, b| b["updatedAt"].as_str().cmp(&a["updatedAt"].as_str()));
    Value::Array(rows).to_string()
}

/// The chat's status while its Stop is on its way.
fn say_stopping(status: &mut Value) {
    if !status["activity"].is_null() {
        status["activity"]["label"] = json!("Stopping");
        status["stopping"] = json!(true);
    }
}

/// The line above the message box and the toast (`chatStatus`): the chat's status, with the toast's id (its timer ends
/// only its own), when the app continues the chat after its usage limit, and its usage pause.
fn status_json(state: &ChatState, shared: &Shared, thread_id: &str) -> String {
    let status = state.status();
    let mut shown = status.to_json();
    if let Some(toast) = &status.toast {
        shown["toast"]["id"] = json!(toast.id);
    }
    let mut stopping = shared.stopping.lock().unwrap();
    if *stopping == thread_id {
        // Until its reply ends.
        if status.activity.is_none() {
            stopping.clear();
        } else {
            say_stopping(&mut shown);
        }
    }
    drop(stopping);
    let list = shared.list.lock().unwrap();
    shown["continuesAt"] = json!(list.continues_at(thread_id));
    shown["usagePause"] = list.usage_pause(thread_id).cloned().unwrap_or(Value::Null);
    shown["signIn"] = state.sign_in();
    shown.to_string()
}

/// What a chat's open asks for besides its window, each answer independent of the others: the dialogs still open, omp's
/// state (where it continues, the model and thinking level), the goal, the roles, plan mode and what its extensions show
/// beside the box. The subagents come in when they do (`read_agents`): the chat is open without them.
type Rest = (
    Result<Vec<Value>, CallError>,
    Result<Value, CallError>,
    Result<Value, CallError>,
    Result<Option<Value>, CallError>,
    Result<Value, CallError>,
    Result<Value, CallError>,
);

async fn read_rest(connection: &Connection, thread_id: &str) -> Rest {
    tokio::join!(
        follow::open_requests(connection, thread_id),
        models::chat_state(connection, thread_id),
        models::request(connection, thread_id, "goal", json!({ "op": "get" })),
        models::role_models(connection, thread_id),
        models::plan_mode(connection, thread_id),
        connection.call("A0.chatSession", "uiState", json!({ "threadId": thread_id })),
    )
}

/// omp's roster of the chat's subagents with their progress followed, and the ones that ended before (their transcripts
/// beside the chat's file record it; omp's roster forgets them when the chat's omp starts again), as the web's
/// `#followAgents`: asked for together, one after another took three round trips.
///
/// Of the ended ones the newest and how many more there are, until `all` are wanted: a chat may have hundreds.
async fn read_agents(
    connection: &Connection,
    thread_id: &str,
    session_file: Option<&str>,
    all: bool,
) -> Result<(Vec<Value>, Vec<Value>, usize), CallError> {
    let some = connection.has_capability("host.helpers");
    let list = |wanted: bool, newest: Option<usize>| async move {
        let Some(file) = session_file.filter(|_| wanted) else { return Ok(Value::Null) };
        let mut args = json!({ "sessionFile": file });
        if let Some(newest) = newest {
            args["newest"] = json!(newest);
        }
        match connection.call(SESSION_FILES, "listSubagents", args).await {
            Err(CallError::App(error)) if error.code == "not_found" => Ok(Value::Null),
            answer => answer,
        }
    };
    let (_, live, newest, whole) = tokio::join!(
        connection.call("A0.chatSession", "setSubagentSubscription", json!({ "threadId": thread_id, "level": "progress" })),
        models::request(connection, thread_id, "get_subagents", json!({})),
        // The names that are still known come with the newest only.
        list(some, Some(NEWEST_AGENTS)),
        list(all || !some, None),
    );
    let (newest, whole) = (newest?, whole?);
    let listed = |answer: &Value| answer["transcripts"].as_array().map_or(0, Vec::len);
    let unread = if all || !some { 0 } else { (newest["total"].as_u64().unwrap_or(0) as usize).saturating_sub(listed(&newest)) };
    let mut ended = omp_core::details::ended_agents(&newest["transcripts"]);
    let named: HashSet<String> = ended.iter().filter_map(|agent| agent["id"].as_str().map(str::to_owned)).collect();
    let others = omp_core::details::ended_agents(&whole["transcripts"]);
    ended.extend(others.into_iter().filter(|agent| !agent["id"].as_str().is_some_and(|id| named.contains(id))));
    Ok((live?["subagents"].as_array().cloned().unwrap_or_default(), ended, unread))
}

/// How many of a chat's ended subagents are read as it opens (the web's `NEWEST_AGENTS`).
const NEWEST_AGENTS: usize = 20;

/// Has the chat's subagents read beside it (`read_agents`).
fn ask_agents(
    reads: &mut tokio::task::JoinSet<FileRead>,
    connection: &Arc<Connection>,
    thread_id: &str,
    file: Option<&str>,
    all: bool,
) {
    let (connection, thread_id, file) = (Arc::clone(connection), thread_id.to_owned(), file.map(str::to_owned));
    let read = async move { FileRead::Agents(read_agents(&connection, &thread_id, file.as_deref(), all).await.ok()) };
    reads.spawn_on(read, runtime().handle());
}

/// Keeps what the chat shows of its file for its next open, written off the chat's own task.
fn keep_shown(dir: Option<&std::path::Path>, thread_id: &str, state: &ChatState) {
    let Some(dir) = dir else { return };
    let entries: Vec<Value> = state.file_entries().into_iter().cloned().collect();
    if entries.is_empty() {
        return;
    }
    let (dir, id, has_older) = (dir.to_owned(), thread_id.to_owned(), state.has_older());
    runtime().spawn_blocking(move || omp_core::kept::keep_chat(&dir, &id, &entries, has_older, None));
}

/// What the chat list's task tells the one that keeps the other chats' copies current (`keep_current`).
enum FileNews {
    Grown(current::Chat),
    Gone(String),
    /// The list came, or a turn ended: the chats it names are looked at soon.
    Listed,
}

/// How often the chats whose files grew are brought up to date, while the window is in front and while it is not.
const GROWN_EVERY: Duration = Duration::from_secs(15);
const GROWN_AT_REST: Duration = Duration::from_secs(60);
/// The list's chats are looked at this long after the list came or a turn ended, and this often.
const LISTED_AFTER: Duration = Duration::from_secs(3);
const LISTED_EVERY: Duration = Duration::from_secs(5 * 60);

/// Keeps the copies of the chats that are not on screen current (`omp_core::current`), over one connection.
async fn keep_current(
    shared: Arc<Shared>,
    generation: Arc<AtomicU64>,
    mine: u64,
    connection: Arc<Connection>,
    mut news: tokio::sync::mpsc::UnboundedReceiver<FileNews>,
) {
    let Some(dir) = kept::state_file(kept::CHATS) else { return };
    let on_screen = |id: &str| shared.chat.lock().unwrap().as_ref().is_some_and(|chat| chat.thread_id == id);
    let mut grown: HashMap<String, current::Chat> = HashMap::new();
    let mut grown_at = std::time::Instant::now();
    let mut listed_at = std::time::Instant::now() + LISTED_AFTER;
    let mut look = tokio::time::interval(Duration::from_secs(1));
    look.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            _ = connection.wait_ended() => return,
            told = news.recv() => match told {
                Some(FileNews::Grown(chat)) => {
                    grown.insert(chat.id.clone(), chat);
                }
                Some(FileNews::Gone(id)) => {
                    grown.remove(&id);
                }
                Some(FileNews::Listed) => listed_at = listed_at.min(std::time::Instant::now() + LISTED_AFTER),
                None => return,
            },
            _ = look.tick() => {
                if generation.load(Ordering::SeqCst) != mine {
                    return;
                }
                if std::time::Instant::now() >= listed_at {
                    listed_at = std::time::Instant::now() + LISTED_EVERY;
                    let chats = shared.list.lock().unwrap().to_keep(current::LISTED);
                    let _ = current::refresh_listed(&connection, &dir, &chats, &on_screen).await;
                }
                let every = if shared.window_active.load(Ordering::SeqCst) { GROWN_EVERY } else { GROWN_AT_REST };
                if !grown.is_empty() && grown_at.elapsed() >= every {
                    grown_at = std::time::Instant::now();
                    let asked = std::mem::take(&mut grown).into_values().collect();
                    for chat in current::refresh_grown(&connection, &dir, asked, &on_screen).await {
                        grown.insert(chat.id.clone(), chat);
                    }
                }
            }
        }
    }
}

/// The open chat's rows as the list draws them: each as `[key, its JSON]`. The list compares those strings with what it
/// holds and redraws only the rows that changed; parsing every row and writing it out again to compare took the window's
/// thread 100–160 ms on each change of a 68-row chat while a reply streamed (the owner's laptop, 2026-12-20).
fn rows_json(state: &ChatState, keys: &mut HashMap<String, String>, grouping: bool) -> String {
    let snapshot = state.snapshot();
    let results = call_results(&snapshot.entries, &snapshot.active_tools);
    // What the web app's transcript does not draw (a tool's result, a message omp keeps from view) comes back null.
    let mut rows = transcript(&snapshot, keys, grouping);
    named_as_written(&mut rows);
    let mut rows: Vec<Value> = rows
        .iter()
        .map(|row| view_row(row, &results))
        .filter(|row| !row.is_null())
        .collect();
    for row in &mut rows {
        if !row["key"].as_str().is_some_and(|key| state.shows_whole(key)) {
            cut_long(row);
        }
    }
    // The chat's first entry's time on its first row, for the band at the top ("Beginning of the chat · Dec 5, 2026"),
    // once the window reaches the chat's beginning (the web's `TranscriptList`, `entries[0].timestamp`).
    if !state.has_older() {
        if let (Some(first), Some(began)) = (rows.first_mut(), snapshot.entries.first().map(began)) {
            first["began"] = began;
        }
    }
    let pairs: Vec<Value> = rows.iter().map(|row| json!([row["key"].as_str().unwrap_or_default(), row.to_string()])).collect();
    Value::Array(pairs).to_string()
}

/// When an entry was written; one that came by events has only its message's time, in ms.
fn began(entry: &Value) -> Value {
    let written = &entry["timestamp"];
    if written.is_null() { entry["message"]["timestamp"].clone() } else { written.clone() }
}

/// The folder the sidebar most likely starts in, before the server has said a word: `current`, else the last choice, else
/// the folder the server started in last time (`launch`).
fn likely_folder(current: Option<String>, launch: Option<&str>) -> Option<String> {
    current
        .or_else(|| kept::state_file(kept::FOLDER).as_deref().and_then(kept::folder))
        .or_else(|| launch.map(str::to_owned))
}

/// Where the sidebar starts, on a link that is up.
struct FolderStart {
    folder: String,
    home: String,
    /// Why it is not the folder chosen before; empty when it is.
    notice: String,
    /// The folder the server started in.
    launch: String,
}

/// The sidebar starts in the last choice, if it still opens, else the folder the server started in. All is asked at once,
/// the folder the server started in taken for the one of last time (`last_launch`): one after another took two round trips,
/// and the chat list waited for them.
async fn start_folder(connection: &Connection, current: Option<String>, last_launch: Option<&str>) -> Result<FolderStart, String> {
    let state_file = kept::state_file(kept::FOLDER);
    let chosen = current.or_else(|| state_file.as_deref().and_then(kept::folder));
    let host = |folder: &str| connection.call("A1.hostMetadata", "read", json!({ "folder": folder }));
    let (info, of_chosen, of_last) = tokio::join!(
        connection.call("A0.app", "serverInfo", json!({})),
        async {
            match chosen.as_deref() {
                Some(folder) => Some(host(folder).await),
                None => None,
            }
        },
        async {
            match last_launch.filter(|launch| chosen.as_deref() != Some(*launch)) {
                Some(launch) => Some(host(launch).await),
                None => None,
            }
        },
    );
    let info = info.map_err(|e| e.to_string())?;
    let launch = info["launchFolder"].as_str().ok_or("The server named no folder.")?;
    let chosen = chosen.as_deref().filter(|folder| *folder != launch);
    // Only the server's own answer says that it does not open: with the link lost before it, the list went to the start
    // folder and the choice was forgotten (Dec 23).
    let opens: Result<bool, String> = match (chosen, &of_chosen) {
        (Some(_), Some(Err(error @ CallError::Ended(_)))) => Err(error.to_string()),
        (Some(_), Some(answer)) => Ok(answer.is_ok()),
        _ => Ok(true),
    };
    let home = match (of_chosen, of_last) {
        (Some(answer), _) if chosen.is_none() => answer,
        (_, Some(answer)) if last_launch == Some(launch) => answer,
        _ => host(launch).await,
    };
    let opens = opens?;
    let home = home.as_ref().ok().and_then(|answer| answer["displayPath"].as_str())
        .and_then(|shown| omp_core::folder::home_of(launch, shown)).unwrap_or_default();
    if let Some(folder) = chosen.filter(|_| !opens) {
        if let Some(path) = state_file.as_deref() {
            if kept::folder(path).as_deref() == Some(folder) {
                kept::keep_folder(path, None);
            }
        }
        return Ok(FolderStart {
            folder: launch.to_owned(),
            home: home.to_owned(),
            notice: format!("The folder chosen before, {folder}, could not be opened. This is {launch}."),
            launch: launch.to_owned(),
        });
    }
    Ok(FolderStart {
        folder: chosen.unwrap_or(launch).to_owned(),
        home: home.to_owned(),
        notice: String::new(),
        launch: launch.to_owned(),
    })
}

/// Connects with `saved` and keeps the link up: reads the chats each time it gets in (and follows the open chat
/// again), waits after a lost link, and stops at a refusal as not paired (forgetting the key) or when a newer start,
/// pairing or forget took over.
async fn stay_connected(qt: Qt, shared: Arc<Shared>, chats: Arc<AtomicU64>, generation: Arc<AtomicU64>, mine: u64, saved: SavedServer) {
    let mut backoff = Backoff::default();
    let mut started = false;
    // How long a try may take: doubled after a try that ran out of time, and after a welcome three times what it took
    // (a slow link stays slow), within `WELCOME_WITHIN`..`LONGEST_WELCOME_WITHIN`.
    let mut within = WELCOME_WITHIN;
    let current = || generation.load(Ordering::SeqCst) == mine;
    // The link lost last and not back yet, told as a `link` probe line once it is (the owner, Dec 19: "probes for
    // constant connection drops"): when, by the clock that stops while the computer sleeps and by the wall clock (their
    // gap is a sleep, told as `away`), why, and how long nothing had come over it.
    let mut lost: Option<LostLink> = None;
    // A spare welcomed while the link went silent, which takes its place (no new connection's handshake).
    let mut ready: Option<Connection> = None;
    // The one begun before the window was there, for the first try; one to another server is let go.
    let taken = EARLY.lock().unwrap().take();
    let mut early = match taken {
        Some(begun) if begun.server == saved => Some(begun),
        other => {
            if let Some(begun) = other {
                let_go_of_spare(begun.link).await;
            }
            None
        }
    };
    // How long tries usually take to be welcomed: a try gets a spare once it takes longer (`SPARE_AFTER` at least).
    let mut usual = Duration::ZERO;
    while current() {
        let wait = if ready.is_some() { Duration::ZERO } else { backoff.next_wait() };

        if !wait.is_zero() {
            tokio::select! {
                () = tokio::time::sleep(wait) => {},
                () = shared.reconnect_now.notified() => {},
            }
        }
        if !current() {
            return;
        }
        apply(&qt, &generation, mine, vec![Change::State("connecting")]);
        recorder::noted("link connecting");
        let mut tried = std::time::Instant::now();
        let mut begun_before = false;
        let opened = match (ready.take(), early.take()) {
            (Some(spare), _) => Ok(spare),
            (None, Some(begun)) => {
                (tried, begun_before) = (begun.since, true);
                begun.link.await.unwrap_or_else(|error| Err(Ended::Lost(format!("The server could not be reached: {error}"))))
            }
            (None, None) => Connection::open_racing(&saved.origin, &saved.key, me(), within, SPARE_AFTER.max(usual)).await,
        };
        let connection = match opened {
            Ok(connection) => {
                // One begun before may have been ready for a while.
                let took = if begun_before { connection.welcome_took() } else { tried.elapsed() };
                within = (took * 3).clamp(WELCOME_WITHIN, LONGEST_WELCOME_WITHIN);
                usual = if usual.is_zero() { took } else { (usual * 7 + took * 3) / 10 };
                Arc::new(connection)
            }
            Err(Ended::Unpaired) => return unpaired(&qt, &shared, &generation, mine).await,
            Err(why) => {
                if tried.elapsed() >= within {
                    within = (within * 2).min(LONGEST_WELCOME_WITHIN);
                }
                apply(&qt, &generation, mine, vec![Change::State("offline"), Change::Problem(why.to_string())]);
                continue;
            }
        };
        backoff.reset();
        *shared.connection.lock().unwrap() = Some(Arc::clone(&connection));
        shared.linked.send_modify(|links| *links += 1);
        runtime().spawn(follow_shares(qt.clone(), Arc::clone(&shared), Arc::clone(&generation), mine, Arc::clone(&connection)));
        recorder::noted("link open");
        runtime().spawn(follow_threads(qt.clone(), Arc::clone(&shared), Arc::clone(&generation), mine, Arc::clone(&connection)));
        runtime().spawn(follow_devices(qt.clone(), Arc::clone(&generation), mine, Arc::clone(&connection)));
        runtime().spawn(follow_machines(qt.clone(), Arc::clone(&generation), mine, Arc::clone(&connection)));
        runtime().spawn(look_for_update(qt.clone(), Arc::clone(&generation), mine, Arc::clone(&connection)));
        runtime().spawn(follow_look(qt.clone(), Arc::clone(&shared), Arc::clone(&generation), mine, Arc::clone(&connection)));
        let last = LastShown { server: saved.origin.clone() };
        runtime().spawn(follow_usage_limits(qt.clone(), Arc::clone(&generation), mine, Arc::clone(&connection), last.clone()));
        runtime().spawn(follow_secrets(qt.clone(), Arc::clone(&generation), mine, Arc::clone(&connection), last.clone()));
        runtime().spawn(follow_speech_settings(qt.clone(), Arc::clone(&generation), mine, Arc::clone(&connection), last));
        runtime().spawn(follow_waiting(qt.clone(), Arc::clone(&generation), mine, Arc::clone(&connection)));
        runtime().spawn(follow_agents(qt.clone(), Arc::clone(&generation), mine, Arc::clone(&connection)));
        for (capability, stream, tell) in PAGES_TOLD {
            runtime().spawn(follow_told(qt.clone(), Arc::clone(&generation), mine, Arc::clone(&connection), capability, stream, tell));
        }
        runtime().spawn(look_at_mark(qt.clone(), Arc::clone(&generation), mine, Arc::clone(&connection), saved.origin.clone()));
        crate::applog::tell(&saved.origin);
        runtime().spawn(tell_errors(Arc::clone(&generation), mine, Arc::clone(&connection)));
        runtime().spawn(tell_probes(Arc::clone(&generation), mine, Arc::clone(&connection)));
        runtime().spawn(tell_moments(Arc::clone(&generation), mine, Arc::clone(&connection), saved.origin.clone()));
        let before = shared.folder.borrow().clone();
        let last = shared.last_shown();
        let last_launch = last.value(LAUNCH_FOLDER).and_then(|kept| kept.as_str().map(str::to_owned));
        let known = started.then(|| before.clone());
        // The chat list is read beside it, for the folder it will most likely be.
        let (settled, settles) = tokio::sync::oneshot::channel();
        runtime().spawn(follow_chat_list(
            qt.clone(), Arc::clone(&shared), Arc::clone(&generation), mine, Arc::clone(&connection),
            likely_folder(known.clone(), last_launch.as_deref()), settles,
        ));
        let next = start_folder(&connection, known, last_launch.as_deref()).await;
        if !current() {
            connection.close();
            return;
        }
        let mut changes = vec![Change::Problem(String::new()), Change::ServerCan(connection.capabilities().map(str::to_owned).collect())];
        match next {
            Ok(FolderStart { folder, home, notice, launch }) => {
                last.keep(LAUNCH_FOLDER, &json!(launch));
                // One chosen meanwhile stands.
                let now = shared.folder.borrow().clone();
                let (folder, notice) = if now == before { (folder, notice) } else { (now, String::new()) };
                shared.folder.send_replace(folder.clone());
                changes.extend([Change::ServerHome(home), Change::Folder(folder)]);
                if !started || !notice.is_empty() {
                    changes.push(Change::FolderNotice(notice));
                }
                started = true;
            }
            Err(words) => {
                changes.extend([Change::ServerHome(String::new()), Change::Problem(words)]);
            }
        }
        changes.push(Change::State("connected"));
        let from_start = |at: std::time::Instant| at.saturating_duration_since(*crate::applog::STARTED).as_millis() as u64;
        // `begun`: when this link was, so that what the app takes itself is told from the line.
        let fields = json!({ "ms": from_start(std::time::Instant::now()), "begun": from_start(tried) });
        omp_core::probe::emit("connected", &fields);
        if let Some(link) = lost.take() {
            omp_core::probe::emit("link", &link.back());
        }
        apply(&qt, &generation, mine, changes);
        runtime().spawn(send_left(qt.clone(), Arc::clone(&shared), Arc::clone(&generation), mine, Arc::clone(&connection)));
        if started {
            let _ = settled.send(());
        }
        // The chat open in the window is followed again over the new link.
        // One whose open waited for this link is on its way already.
        let this_link = Arc::downgrade(&connection);
        let on_another = |chat: &&OpenChat| {
            !chat.thread_id.is_empty() && chat.link.lock().unwrap().as_ref().is_some_and(|link| !link.ptr_eq(&this_link))
        };
        let reopen = shared.chat.lock().unwrap().as_ref().filter(on_another)
            .map(|chat| (chat.thread_id.clone(), chat.session_file.clone()));
        if let Some((thread_id, session_file)) = reopen {
            follow_chat(qt.clone(), Arc::clone(&shared), Arc::clone(&chats), Opened::Again(thread_id, session_file));
        }
        // Until the link ends, or a newer start takes over (checked each second: it closes this one). A link quiet for
        // `QUIET_BEFORE_CHECK` is asked whether it still answers; one that brings nothing at all is ended as lost, so the
        // window says offline and the loop connects again (a plane's Wi-Fi drops links without closing them).
        let checking = Arc::new(AtomicBool::new(false));
        // How long the link had been quiet when a check got no answer (0: none did): the link then ends as `no-answer`.
        let unanswered = Arc::new(AtomicU64::new(0));
        // A server that beats: silence alone says the link is dead, and a spare is made ready before it is taken so. So
        // does something asked on it that shows no sign of having got there, whatever still comes from it (`owed.rs`).
        let beats = connection.has_capability("host.link-beat");
        let mut spare: Option<tokio::task::JoinHandle<Result<Connection, Ended>>> = None;
        let ended = loop {
            tokio::select! {
                why = connection.wait_ended() => break Some(why),
                opened = async { spare.as_mut().expect("polled only while one is on its way").await }, if spare.is_some() => {
                    spare = None;
                    // Welcomed, it waits ready; failed, another is opened at the next look.
                    match opened {
                        Ok(Ok(welcomed)) => ready = Some(welcomed),
                        _ => continue,
                    }
                }
                () = tokio::time::sleep(Duration::from_secs(1)) => {}
            }
            if !current() {
                connection.close();
                break None;
            }
            if beats {
                let quiet = connection.quiet();
                let owed = connection.look_at_owed();
                let silent = quiet + SPARE_BEFORE_DEAD >= BEAT_SILENT_TOO_LONG;
                if !silent && owed == Look::Nothing {
                    // The link brings what is sent on it, both ways: its spare is not needed.
                    if let Some(handle) = spare.take() {
                        let_go_of_spare(handle).await;
                    }
                    if let Some(unneeded) = ready.take() {
                        unneeded.close();
                    }
                    continue;
                }
                let unheard = owed == Look::Unanswered;
                if (silent || unheard) && spare.is_none() && ready.is_none() {
                    let (origin, key) = (saved.origin.clone(), saved.key.clone());
                    spare = Some(runtime().spawn(async move {
                        Connection::open_racing(&origin, &key, me(), within, SPARE_AGAIN_AFTER).await
                    }));
                }
                if ready.is_some() && (unheard || quiet >= BEAT_SILENT_TOO_LONG) {
                    unanswered.store((quiet.as_millis() as u64).max(1), Ordering::SeqCst);
                    connection.close();
                    break Some(Ended::Lost("The link stopped answering; a spare took its place.".to_owned()));
                }
                if quiet >= BEAT_SILENT_TOO_LONG * SILENT_KEPT_TIMES {
                    unanswered.store((quiet.as_millis() as u64).max(1), Ordering::SeqCst);
                    connection.close();
                    break Some(Ended::Lost("The link stopped answering.".to_owned()));
                }
                continue;
            }
            if connection.quiet() >= QUIET_BEFORE_CHECK && !checking.swap(true, Ordering::SeqCst) {
                let (link, checking, unanswered) =
                    (Arc::clone(&connection), Arc::clone(&checking), Arc::clone(&unanswered));
                runtime().spawn(async move {
                    let alive = link.check(link.check_within()).await;
                    if !alive {
                        unanswered.store((link.quiet().as_millis() as u64).max(1), Ordering::SeqCst);
                    }
                    checking.store(false, Ordering::SeqCst);
                });
            }
        };
        if let Some(handle) = spare.take() {
            let_go_of_spare(handle).await;
        }
        *shared.connection.lock().unwrap() = None;
        match ended {
            None => {
                if let Some(ready) = ready.take() {
                    ready.close();
                }
                return;
            }
            Some(Ended::Unpaired) => return unpaired(&qt, &shared, &generation, mine).await,
            Some(why) => {
                recorder::noted("link lost");
                let quiet_ms = unanswered.load(Ordering::SeqCst);
                lost = Some(LostLink {
                    at: std::time::Instant::now(),
                    wall: std::time::SystemTime::now(),
                    cause: if quiet_ms > 0 { "no-answer" } else { "closed" },
                    quiet_ms: if quiet_ms > 0 { quiet_ms } else { connection.quiet().as_millis() as u64 },
                });
                apply(&qt, &generation, mine, vec![Change::State("offline"), Change::Problem(why.to_string())])
            }
        }
    }
}

/// The link begun before the window is there (`begin_link`).
static EARLY: Mutex<Early<tokio::task::JoinHandle<Result<Connection, Ended>>>> = Mutex::new(Early::Not);

/// Begins the link to the paired server while the window is still being made. Only with the key at hand: a keyring that has
/// to ask the person does it once the window can say why (`saved_server`). A server of this computer is looked for first
/// (`start`), and is near enough.
pub fn begin_link() {
    runtime().spawn_blocking(|| {
        if !keystore::at_hand() {
            return;
        }
        let Ok(Some(saved)) = keystore::load() else { return };
        if local::is_local_origin(&saved.origin) {
            return;
        }
        EARLY.lock().unwrap().begin(saved, |saved| {
            let SavedServer { origin, key } = saved.clone();
            runtime().spawn(async move { Connection::open_racing(&origin, &key, me(), WELCOME_WITHIN, SPARE_AFTER).await })
        });
    });
}

/// Lets a spare link go that the link it was opened for no longer needs: a finished one is closed, one still on its way
/// is stopped (its socket closes).
async fn let_go_of_spare(handle: tokio::task::JoinHandle<Result<Connection, Ended>>) {
    if handle.is_finished() {
        if let Ok(Ok(connection)) = handle.await {
            connection.close();
        }
    } else {
        handle.abort();
    }
}

/// A link lost and not back yet (`stay_connected`).
struct LostLink {
    at: std::time::Instant,
    wall: std::time::SystemTime,
    cause: &'static str,
    quiet_ms: u64,
}

/// A wall-clock gap this much longer than the awake time is a sleep of the computer.
const SLEPT_OVER: Duration = Duration::from_secs(30);

/// A chat not live this long after its open began is told as stuck, as the web app's open watch does (`OPEN_STUCK_MS`).
const OPEN_STUCK: Duration = Duration::from_secs(120);

impl LostLink {
    /// Its `link` probe line, now that a new link is up: the web app's `link` trace's fields (`linkTrace`), so the
    /// server's alarm counts the desktop app's drops as it counts the pages'.
    fn back(&self) -> Value {
        let awake = self.at.elapsed();
        let wall = self.wall.elapsed().unwrap_or(awake);
        let slept = wall.saturating_sub(awake) > SLEPT_OVER;
        let mut fields = json!({
            "cause": if slept { "away" } else { self.cause },
            "outage_ms": awake.as_millis() as u64,
            "to_welcome_ms": awake.as_millis() as u64,
        });
        if !slept {
            fields["quiet_ms"] = json!(self.quiet_ms);
        }
        fields
    }
}

/// This computer's server: the one running, else the omp-app command started (it records itself when it listens).
fn this_computers_server() -> Result<LocalServer, String> {
    if let Some(server) = local::running() {
        return Ok(server);
    }
    let command = local::installed_command()
        .ok_or("omp-app is not installed on this computer: install its package, or pair with a server.")?;
    local::start(&command, Duration::from_secs(30))
}

/// Enters a one-time code: the device key when it was right, else what to tell the person.
async fn key_for_code(origin: &str, code: &str) -> Result<String, String> {
    match Pairing::new(origin).enter_code(code, &device_name()).await {
        Ok(CodeEntered::Paired { key: Some(key), .. }) => Ok(key),
        Ok(CodeEntered::Paired { key: None, .. }) | Err(PairingError::Unknown) => Err(PairingError::Unknown.to_string()),
        Ok(CodeEntered::Wrong { tries_left }) => Err(format!("That code is not right ({tries_left} tries left).")),
        Ok(CodeEntered::Expired) => {
            Err("That code no longer works: make a new one with omp-app pair, or in Settings → Devices.".into())
        }
        Err(error) => Err(error.to_string()),
    }
}

/// Keeps the server and key in the keyring, then connects to it.
async fn keep_and_connect(
    qt: Qt,
    shared: Arc<Shared>,
    chats: Arc<AtomicU64>,
    generation: Arc<AtomicU64>,
    mine: u64,
    saved: SavedServer,
) {
    let back = |words: String| vec![Change::State("unpaired"), Change::Problem(words)];
    let keep = saved.clone();
    match tokio::task::spawn_blocking(move || keystore::save(&keep)).await {
        Ok(Ok(())) => {}
        Ok(Err(error)) => return apply(&qt, &generation, mine, back(error.to_string())),
        Err(_) => return apply(&qt, &generation, mine, back("The keyring could not be used.".into())),
    }
    apply(&qt, &generation, mine, vec![Change::Server(saved.origin.clone())]);
    stay_connected(qt, shared, chats, generation, mine, saved).await;
}

async fn unpaired(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64) {
    *shared.connection.lock().unwrap() = None;
    shared.folder.send_replace(String::new());
    let _ = tokio::task::spawn_blocking(keystore::forget).await;
    apply(
        qt,
        generation,
        mine,
        vec![
            Change::State("unpaired"),
            Change::Server(String::new()),
            Change::Problem("The server no longer knows this computer: pair it again.".into()),
            Change::Folder(String::new()),
            Change::ServerHome(String::new()),
            Change::FolderNotice(String::new()),
        ]
        .into_iter()
        .chain(no_threads())
        .collect(),
    );
}

/// A log's session goes over the link of a window with `server`, and over the next one a window makes once that is lost.
async fn borrow_links(qt: Qt, shared: Arc<Shared>, generation: Arc<AtomicU64>, mine: u64, server: String) {
    apply(&qt, &generation, mine, vec![Change::Server(server.clone())]);
    let of_a_window = || {
        let windows = SESSIONS.lock().unwrap();
        windows.iter().filter_map(|(_, window)| window.upgrade()).find_map(|window| {
            let there = one_name(&window.server.lock().unwrap()) == one_name(&server);
            let connection = window.connection().filter(|connection| there && connection.ended().is_none())?;
            // It draws its steps as that window's look says.
            shared.ungrouped.store(window.ungrouped.load(Ordering::SeqCst), Ordering::SeqCst);
            Some(connection)
        })
    };
    while generation.load(Ordering::SeqCst) == mine && !shared.closed.load(Ordering::SeqCst) {
        let Some(connection) = of_a_window() else {
            tokio::time::sleep(Duration::from_millis(100)).await;
            continue;
        };
        *shared.connection.lock().unwrap() = Some(Arc::clone(&connection));
        shared.linked.send_modify(|links| *links += 1);
        let can = connection.capabilities().map(str::to_owned).collect();
        apply(&qt, &generation, mine, vec![Change::ServerCan(can), Change::State("connected")]);
        connection.wait_ended().await;
        apply(&qt, &generation, mine, vec![Change::State("offline")]);
    }
}

/// What `follow_chat` follows.
enum Opened {
    /// A chat of the list, opened in the window: its id, and its file when that is known.
    Saved(String, Option<String>),
    /// The chat the window shows already, over the next link or opened anew: what stands there stays until all of it is
    /// in. The kept copy, from the last turn's end, stood in for it: at each new link the running reply and the
    /// message it answers went for seconds (Dec 23).
    Again(String, Option<String>),
    /// A new chat in the chosen folder, with its first message.
    New(Option<Message>),
}

/// Follows a chat in the window. Any chat followed before is let go.
fn follow_chat(qt: Qt, shared: Arc<Shared>, chats: Arc<AtomicU64>, opened: Opened) {
    let stands = matches!(opened, Opened::Again(..));
    let (existing, first) = match opened {
        Opened::Saved(id, file) | Opened::Again(id, file) => (Some((id, file)), None),
        Opened::New(first) => (None, first),
    };
    let mine = chats.fetch_add(1, Ordering::SeqCst) + 1;
    let working = Arc::new(AtomicBool::new(false));
    let task_working = Arc::clone(&working);
    let link = Arc::new(Mutex::new(None));
    let task_link = Arc::clone(&link);
    let open = Arc::new(AtomicBool::new(false));
    let task_open = Arc::clone(&open);
    let newest = Arc::new(AtomicU64::new(0));
    let task_newest = Arc::clone(&newest);
    let older = Arc::new(OlderAsked::default());
    let task_older = Arc::clone(&older);
    let task_shared = Arc::clone(&shared);
    let task_qt = qt.clone();
    let task_chats = Arc::clone(&chats);
    let (commands, mut asked) = tokio::sync::mpsc::unbounded_channel::<Command>();
    let name = match (&existing, &first) {
        (Some((id, _)), _) => id.clone(),
        (None, Some(message)) => message.chat.clone(),
        (None, None) => new_chat_name(),
    };
    let task_name = name.clone();
    let previous = shared.chat.lock().unwrap().take();
    if let Some(previous) = &previous {
        leave_messages(&shared, previous);
    }
    let folder = existing.as_ref().and_then(|(id, _)| {
        previous.as_ref().filter(|chat| chat.thread_id == *id && !chat.folder.is_empty()).map(|chat| chat.folder.clone())
            .or_else(|| Some(shared.folder_of(id)))
    }).unwrap_or_else(|| shared.folder.borrow().clone());
    let open_folder = folder.clone();
    // A chat named without its file (a link, the dashboard) takes the list's: with it, the newest window is read
    // while the open runs, not after it (one more round trip, half a second from China: the owner's 0.2.88 log).
    let existing = existing.map(|(id, file)| {
        let file = file.or_else(|| shared.list.lock().unwrap().chat_file(&id).map(str::to_owned));
        (id, file)
    });
    // What the window holds while the open runs: the chat named, or none yet for a new one.
    let (thread_id, session_file) = existing.clone().unwrap_or_default();
    let handle = runtime().spawn(async move {
        let (qt, shared, chats, working, link, open) = (task_qt, task_shared, task_chats, task_working, task_link, task_open);
        let older = task_older;
        // A message sent from here on is told from what the chat holds now.
        let holds = |state: &ChatState| task_newest.store(state.newest_time().unwrap_or(0.0) as u64, Ordering::SeqCst);
        let name = task_name;
        // The open's steps, in ms from its start, for a `chat-open` probe line once live, or a `chat-open-stuck` one
        // if it is not live within `OPEN_STUCK` (the owner, Dec 19: "Sometimes it takes forever"): the server's alarm
        // reads them as it reads the pages' chat-open traces.
        let began = std::time::Instant::now();
        let open_marks = Arc::new(std::sync::Mutex::new(serde_json::Map::new()));
        let open_live = Arc::new(AtomicBool::new(false));
        {
            let (marks, live, chats) = (Arc::clone(&open_marks), Arc::clone(&open_live), Arc::clone(&chats));
            let new_chat = existing.is_none();
            runtime().spawn(async move {
                tokio::time::sleep(OPEN_STUCK).await;
                // Live, or another chat opened since: nothing to tell.
                if live.load(Ordering::SeqCst) || chats.load(Ordering::SeqCst) != mine {
                    return;
                }
                let mut fields = marks.lock().unwrap().clone();
                fields.insert("waited_ms".into(), json!(OPEN_STUCK.as_millis() as u64));
                fields.insert("new_chat".into(), json!(u8::from(new_chat)));
                omp_core::probe::emit("chat-open-stuck", &Value::Object(fields));
            });
        }
        let mark = |name: &str| {
            open_marks.lock().unwrap().insert(name.to_owned(), json!(began.elapsed().as_millis() as u64));
        };
        // Another chat left is let go without waiting for the server's answer, so the next one opens at once; the same
        // chat opened again is closed first, so the close cannot land after its new open. A new one whose open is still
        // under way ends by itself, once it has an id to close.
        if let Some(previous) = previous.filter(|previous| !previous.thread_id.is_empty()) {
            previous.task.abort();
            match shared.connection() {
                Some(connection) if existing.as_ref().is_some_and(|(id, _)| *id == previous.thread_id) => {
                    follow::close(&connection, &previous.thread_id).await;
                }
                Some(connection) => {
                    runtime().spawn(async move { follow::close(&connection, &previous.thread_id).await });
                }
                None => {}
            }
        }
        apply_chat(
            &qt,
            &chats,
            mine,
            vec![ChatChange::Folder(folder.clone()), ChatChange::State("opening"), ChatChange::Problem(String::new()), ChatChange::Action("")],
        );
        let mut state = ChatState::new(now);
        if let Some((id, _)) = &existing {
            state.set_services(shared.services.lock().unwrap().of(id));
        }
        let mut details = omp_core::details::Details::new(now);
        let mut btw = omp_core::btw::Btw::new(now);
        // The copy this computer kept of the chat shows at once, before the server answers (seconds over a slow link); the
        // server's window replaces it when it comes.
        let kept_chats = omp_core::kept::state_file(omp_core::kept::CHATS);
        let mut from_kept = false;
        // Its open threads too, for the Workbench.
        if let Some((id, _)) = &existing {
            load_threads(&shared, id);
        }
        if let (Some((id, _)), Some(dir)) = (&existing, &kept_chats) {
            if let Some((entries, has_older)) = omp_core::kept::kept_chat(dir, id) {
                from_kept = true;
                state.set_window(entries, has_older, false);
                holds(&state);
                settle_sending(&shared, id, &state);
                if !stands {
                    let mut keys = HashMap::new();
                    apply_chat(
                        &qt,
                        &chats,
                        mine,
                        vec![rows_change(&shared, id, &state, &mut keys), ChatChange::HasOlder(state.has_older())],
                    );
                }
                mark("kept_window_ms");
            }
            // Also under a chat that stands, over its next link: the panel went back to "Reading…" once the chat was open.
            if let Some(records) = shared.last_shown().value(&format!("btw {id}")) {
                btw.set_records(records.as_array().map_or(&[][..], Vec::as_slice));
                if !stands {
                    apply_chat(&qt, &chats, mine, vec![ChatChange::SideQuestions(btw_view(&btw, &None))]);
                }
            }
        }
        // The file's window shows as soon as it is read, while the open may still wait on the chat's omp; and the older ones
        // its view asks for meanwhile.
        let window_shown = AtomicBool::new(false);
        let shown = |state: &ChatState| {
            holds(state);
            if let Some((id, _)) = &existing {
                settle_sending(&shared, id, state);
            }
            let first = !window_shown.swap(true, Ordering::SeqCst);
            // Over its next link the chat stands as it is until it is open again.
            if !stands || !first {
                let mut keys = HashMap::new();
                apply_chat(
                    &qt,
                    &chats,
                    mine,
                    vec![
                        ChatChange::LoadingOlder(false),
                        rows_change(&shared, existing.as_ref().map_or("", |(id, _)| id.as_str()), state, &mut keys),
                        ChatChange::HasOlder(state.has_older()),
                    ],
                );
            }
            if first {
                mark("file_window_ms");
            }
            recorder::noted(if first { "newest messages landed" } else { "older messages landed" });
        };
        // A new chat asked for before the server named its folder (the app has just started) waits for that name: it was
        // opened in no folder, which the server refuses, and the first message came back with that refusal's words.
        let folder = if existing.is_none() && folder.is_empty() {
            let mut known = shared.folder.subscribe();
            let named = known.wait_for(|folder| !folder.is_empty()).await.map(|folder| folder.clone());
            let Ok(folder) = named else { return };
            apply_chat(&qt, &chats, mine, vec![ChatChange::Folder(folder.clone())]);
            folder
        } else {
            folder
        };
        // With no link yet (the app just started, or the link is down) what is kept shows, and the open waits for one; a
        // link lost while it opened is no failure either: it opens over the next one (it said "Could not open this chat:
        // Closed." over the chat's own messages).
        let mut lost: Option<Arc<Connection>> = None;
        let server = shared.server.lock().unwrap().clone();
        // Reads beside the chat: over a slow link one takes seconds, and the chat's events and the reader's commands waited
        // for it (Dec 22).
        let mut reads = tokio::task::JoinSet::<FileRead>::new();
        details.asking_agents();
        let (connection, opened, early_rest) = loop {
            reads.abort_all();
            reads = tokio::task::JoinSet::new();
            *link.lock().unwrap() = None;
            let Some(connection) = next_link(&shared, &server, lost.as_ref(), began).await else {
                // What was written in it goes once there is a link again.
                free_messages(&shared, &name);
                *link.lock().unwrap() = Some(Weak::new());
                let failed = vec![ChatChange::State("failed"), ChatChange::Problem("Not connected.".into())];
                apply_chat(&qt, &chats, mine, failed);
                return;
            };
            if chats.load(Ordering::SeqCst) != mine {
                return;
            }
            *link.lock().unwrap() = Some(Arc::downgrade(&connection));
            mark("link_ms");
            // On a server that holds a chat's requests while its open is under way (`host.open-early`), the rest of the
            // chat is asked for beside the open: one round trip for all of it instead of three.
            let early = connection.has_capability("host.open-early");
            let (opened, early_rest) = match &existing {
                Some((id, file)) if early => {
                    let (opened, rest, ()) = tokio::join!(
                        follow::open(&connection, id, file.as_deref(), &mut state, &shown, &older),
                        read_rest(&connection, id),
                        // Last, so they leave after the open.
                        async { ask_agents(&mut reads, &connection, id, file.as_deref(), false) },
                    );
                    (opened, Some((id.clone(), rest)))
                }
                Some((id, file)) => (follow::open(&connection, id, file.as_deref(), &mut state, &shown, &older).await, None),
                None => (follow::open_new(&connection, &folder).await, None),
            };
            if matches!(&opened, Err(CallError::Ended(_))) {
                lost = Some(connection);
                continue;
            }
            break (connection, opened, early_rest);
        };
        let Followed { thread_id, session_file, mut events } = match opened {
            Ok(followed) => followed,
            Err(error) => {
                // As the web app: the file's messages, then why it could not open and what to do about it.
                let mut changes = vec![
                    ChatChange::State("failed"),
                    ChatChange::Problem(open_failure_text(&error)),
                    ChatChange::Action(open_failure_action(&error).as_str()),
                    ChatChange::LoadingOlder(false),
                ];
                if !stands {
                    let thread_id = existing.as_ref().map_or("", |(id, _)| id.as_str());
                    changes.insert(0, rows_change(&shared, thread_id, &state, &mut HashMap::new()));
                }
                apply_chat(&qt, &chats, mine, changes);
                // What was to go into a new chat has nowhere to go: back into the box. A message from here on opens the chat
                // again (`send_message`).
                asked.close();
                let waited = std::iter::from_fn(|| asked.try_recv().ok()).filter_map(|command| match command {
                    Command::Send(message) => Some(message),
                    _ => None,
                });
                for message in first.into_iter().chain(waited).filter(|message| UNSENT.goes(&message.send_id)) {
                    UNSENT.done(&message.send_id);
                    take_off(&qt, &shared, message.id, Some(error.to_string()));
                }
                keep_unsent();
                // Its messages can still be read, the older ones too.
                if let Some((_, Some(file))) = &existing {
                    older.serve(&connection, file, &mut state, &shown).await;
                }
                return;
            }
        };
        mark("open_ms");
        let still = {
            let mut chat = shared.chat.lock().unwrap();
            let still = chats.load(Ordering::SeqCst) == mine;
            if let Some(chat) = chat.as_mut().filter(|_| still) {
                chat.thread_id = thread_id.clone();
                chat.session_file = session_file.clone();
            }
            still
        };
        if !still {
            // A new chat left while it opened: what was written in it is sent apart (`leave_messages`).
            follow::close(&connection, &thread_id).await;
            return;
        }
        UNSENT.named(&name, &thread_id);
        // As in `send_apart`.
        keep_unsent();
        // The window's rows show as soon as it is read, while the rest of the chat (its dialogs, omp's state, the side
        // panels, the model) is asked for: on a link of half a second each way the rows waited behind five more answers,
        // about 3.5 s (the owner's 0.2.88 log, Dec 20).
        holds(&state);
        open.store(true, Ordering::SeqCst);
        settle_sending(&shared, &thread_id, &state);
        if !stands {
            let mut keys = HashMap::new();
            apply_chat(
                &qt,
                &chats,
                mine,
                vec![rows_change(&shared, &thread_id, &state, &mut keys), ChatChange::HasOlder(state.has_older())],
            );
        }
        mark("rows_after_open_ms");
        // The server's window is kept for the chat's next open; again when older windows or a turn's entries come in.
        keep_shown(kept_chats.as_deref(), &thread_id, &state);
        // What the stream holds already is the server's replay of the chat: its rows show, but its dialogs may have been
        // answered since; those still open come from the server's list, read now that the events are followed.
        let mut asks = Asks::default();
        // Those the replay tells of, open or not.
        let mut told = Asks::default();
        let mut proposal = still_up(state.waiting_proposal()).unwrap_or(Value::Null);
        let mut widgets = Vec::<Value>::new();
        let mut tool_args = HashMap::<String, Value>::new();
        // The newest event of the chat's stream that came, and the newest one drawn (`A0.app.reportShown`).
        let mut arrived = 0;
        // The server's replay no longer held the chat's start: what was written before the events began is read again.
        let mut history_lost = false;
        // The rest read beside the open was asked before any of these events.
        let mut asked_turns = state.turns();
        let mut queue = None;
        let drawn = Arc::new(AtomicU64::new(0));
        while let Ok(event) = events.try_recv() {
            arrived = event.seq.max(arrived);
            history_lost |= event.payload["kind"] == HISTORY_LOST;
            queue = follow::queue_of(&event.payload).or(queue);
            state.hear(&event.payload, event.seq);
            told.apply(&event.payload);
            details.apply(&event.payload);
            btw.apply(&event.payload);
            let payload = &event.payload;
            let event_data = &payload["event"];
            match event_data["type"].as_str() {
                Some("tool_execution_start") => {
                    if let (Some(id), Some(args)) = (event_data["toolCallId"].as_str(), event_data.get("args")) {
                        tool_args.insert(id.to_owned(), args.clone());
                    }
                }
                Some("tool_execution_end") => {
                    let id = event_data["toolCallId"].as_str().unwrap_or_default();
                    let args = tool_args.remove(id).unwrap_or(Value::Null);
                    if let Some(found) = plan_of(event_data, &args) {
                        proposal = found;
                    }
                }
                Some("ui_widget") => apply_widget_event(&mut widgets, event_data),
                _ => {}
            }
        }
        // The rest of the chat, asked for beside the open when the server allows it and the open kept the chat's id, else now.
        let mut listed_since = false;
        let (listed, omp_state, goal, roles, plan, beside) = match early_rest {
            Some((asked, rest)) if asked == thread_id => rest,
            _ => {
                listed_since = true;
                asked_turns = state.turns();
                reads.abort_all();
                reads = tokio::task::JoinSet::new();
                ask_agents(&mut reads, &connection, &thread_id, session_file.as_deref(), false);
                let cards = async {
                    if existing.is_none() {
                        let _ = follow::follow_with_cards(&connection, &thread_id).await;
                    }
                };
                // The cards first: omp's questions come as one from then on.
                tokio::join!(cards, read_rest(&connection, &thread_id)).1
            }
        };
        mark("state_ms");
        if let Ok(listed) = listed {
            asks.restore(&listed);
        }
        // Asked before the events came, the list may lack one omp opened since: it is read again, or nobody is asked.
        let list_again = !listed_since && !asks.holds(&told);
        // The server keeps the latest of what each extension shows; what the chat's events brought since stands.
        let came: HashSet<String> = widgets.iter().filter_map(|widget| widget["key"].as_str().map(str::to_owned)).collect();
        for event in beside.iter().flat_map(|shown| shown.as_array().into_iter().flatten()).map(|item| &item["event"]) {
            if event["type"] == "ui_widget" && event["widgetKey"].as_str().is_some_and(|key| !came.contains(key)) {
                apply_widget_event(&mut widgets, event);
            }
        }
        let omp_state = omp_state.unwrap_or(Value::Null);
        // Where omp continues: an Edit made before the open moved it back from the file's end.
        let mut leaf = follow::leaf_of_state(&omp_state);
        // A chat opened while it works, is paused or compacting: its line says so before any event does.
        state.set_state_flags(&omp_state, asked_turns);
        if let Some(queue) = queue.or_else(|| follow::queue_of_state(&omp_state)) {
            apply_chat(&qt, &chats, mine, vec![ChatChange::Queue(queue)]);
        }
        // What the side panels show: the todo list from omp's state, and the goal.
        details.read_state(&omp_state);
        if let Ok(goal) = goal {
            details.set_goal(&goal["goal"]);
        }
        apply_chat(
            &qt,
            &chats,
            mine,
            vec![model_change(&omp_state), roles_change(roles.ok().flatten()), plan_change(plan.ok())],
        );
        if let (false, Some(file)) = (leaf == Leaf::End, &session_file) {
            if let Ok((entries, has_older)) = follow::read_newest(&connection, file, &leaf).await {
                state.set_window(entries, has_older, false);
            }
        }
        let mut keys = HashMap::new();
        let busy = state.snapshot().working;
        holds(&state);
        // Among the events that came during the open may be omp's copy of a message on its way and all of its turn: with
        // nothing to come after them, the message stood there twice until something else happened in the chat.
        settle_sending(&shared, &thread_id, &state);
        working.store(busy, Ordering::SeqCst);
        let older_left = older.take();
        apply_chat(
            &qt,
            &chats,
            mine,
            vec![
                ChatChange::Id(thread_id.clone()),
                ChatChange::State("open"),
                ChatChange::Opened,
                ChatChange::LoadingOlder(older_left),
                rows_change(&shared, &thread_id, &state, &mut keys),
                ChatChange::Working(busy),
                ChatChange::HasOlder(state.has_older()),
                ChatChange::Asks(asks.view().to_string()),
                ChatChange::Status(status_json(&state, &shared, &thread_id)),
                ChatChange::Details(details.view().to_string()),
                ChatChange::SideQuestions(btw_view(&btw, &None)),
                ChatChange::Proposal(json_or_empty(&proposal)),
                ChatChange::Widgets(json!(widgets).to_string()),
            ],
        );
        mark("live_ms");
        open_live.store(true, Ordering::SeqCst);
        // On a slow link a chat with no kept copy got a screen or two first: the next window is asked for now, as
        // scrolling up would, so the rows above are there before the reader gets to them. A kept copy holds them already
        // (reopening a chat read three older windows, 415 KB, on a 64 kbit test link before this, Dec 20).
        if connection.slow() && state.has_older() && !from_kept {
            if let Some(chat) = shared.chat.lock().unwrap().as_ref().filter(|chat| chat.thread_id == thread_id) {
                let _ = chat.commands.send(Command::Older);
            }
        }
        {
            let mut fields = open_marks.lock().unwrap().clone();
            fields.insert("new_chat".into(), json!(u8::from(existing.is_none())));
            omp_core::probe::emit("chat-open", &Value::Object(fields));
        }
        // The chat is shown: its open threads are read next, so any of them opens at once.
        {
            let (shared, connection, thread_id) = (Arc::clone(&shared), Arc::clone(&connection), thread_id.clone());
            runtime().spawn(async move {
                preload_threads(Arc::clone(&shared), Arc::clone(&connection), thread_id.clone()).await;
                preload_menu(&shared, &connection, &thread_id).await;
            });
        }
        let first_goes = first.is_some();
        // What waited for the chat to open goes in the order it was written, and before what is written from now on.
        let sends_after = (qt.clone(), Arc::clone(&shared), thread_id.clone(), session_file.clone());
        let send_next = |message: Message| {
            let (qt, shared, thread_id, file) = sends_after.clone();
            send_in_line(qt, &shared, thread_id, file, message);
        };
        if let Some(message) = first {
            state.expect_turn();
            send_next(message);
        }
        let mut file = session_file;
        let mut dirty = first_goes;
        let mut details_dirty = false;
        // A message of the person's came by the chat's events, or its turn ended, since the rows were last drawn.
        let (mut heard_person, mut turn_over) = (false, false);
        let mut btw_dirty = false;
        let mut btw_problem: Option<String> = None;
        let mut commands_open = true;
        if list_again {
            let (connection, thread_id) = (Arc::clone(&connection), thread_id.clone());
            let read = async move { FileRead::Asks(follow::open_requests(&connection, &thread_id).await.unwrap_or_default()) };
            reads.spawn_on(read, runtime().handle());
        }
        let (mut newest_due, mut newest_out) = (history_lost && file.is_some(), false);
        // Steps opened in a new chat before its file was known: read once it is (they said "Reading…" for good, Dec 23).
        let (mut wholes_wanted, mut naming) = (Vec::new(), false);
        // The entries between a kept copy and the newest window, when more came since than one window holds.
        let (mut gap_out, mut gap_reads) = (false, 0);
        // The next older window, read ahead of the reader once the one before is shown: for the entry it is read
        // before, so scrolling up shows it without waiting on the link (the owner, Dec 21: older messages "should be in
        // milliseconds"). A window shown meanwhile from elsewhere has another oldest entry, and the read goes unused.
        let mut ahead: Option<(String, Vec<Value>, bool)> = None;
        // Asked for while the chat opened and not read then: now.
        let (mut older_wanted, mut older_out, mut read_ahead) = (older_left, false, false);
        let mut tick = tokio::time::interval(PUBLISH_EVERY);
        // How far this chat is, said every few seconds, and what is done when the server finds it behind: a chat that had
        // stopped updating showed nothing wrong (the owner, Dec 22; the web's `ShownSaid`).
        let mut say_shown = tokio::time::interval_at(tokio::time::Instant::now() + SAY_SHOWN_EVERY, SAY_SHOWN_EVERY);
        say_shown.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        let mut caught_up: Option<std::time::Instant> = None;
        // What each run settles with, for omp's notifications while the window is in the background.
        let mut attention = AttentionTracker::default();
        loop {
            if let Some(file) = &file {
                let spawn_window = |reads: &mut tokio::task::JoinSet<FileRead>, before: String, gap: bool| {
                    let (connection, file) = (Arc::clone(&connection), file.clone());
                    reads.spawn_on(
                        async move {
                            let read = follow::read_window(&connection, &file, Some(&before)).await;
                            if gap { FileRead::Gap { before, read } } else { FileRead::Older { before, read } }
                        },
                        runtime().handle(),
                    );
                };
                if newest_due && !newest_out {
                    (newest_due, newest_out) = (false, true);
                    let (connection, file) = (Arc::clone(&connection), file.clone());
                    let (leaf, since) = (leaf.clone(), state.newest_file_id());
                    reads.spawn_on(
                        async move { FileRead::Newest(follow::read_newest_since(&connection, &file, leaf, since).await) },
                        runtime().handle(),
                    );
                }
                let gap = state.gap().map(str::to_owned);
                if let (Some(gap), false) = (&gap, gap_out) {
                    if gap_reads < GAP_WINDOWS {
                        (gap_out, gap_reads) = (true, gap_reads + 1);
                        spawn_window(&mut reads, gap.clone(), true);
                    } else {
                        // Days away from a busy chat: what is between is read as the reader scrolls up, as usual.
                        state.drop_above_gap();
                        gap_reads = 0;
                        dirty = true;
                    }
                }
                let oldest = state.oldest_id().filter(|_| state.has_older()).map(str::to_owned);
                match oldest {
                    Some(oldest) if gap.is_none() => {
                        let ready = ahead.as_ref().is_some_and(|(before, ..)| *before == oldest);
                        if let (true, true, Some((_, entries, has_older))) = (ready, older_wanted, ahead.take_if(|_| ready && older_wanted)) {
                            let more = recorder::More { n: Some(entries.len() as u64), ..recorder::More::default() };
                            recorder::note("older messages landed", more, std::time::Instant::now());
                            state.prepend_window(entries, has_older);
                            (older_wanted, read_ahead) = (false, true);
                            // Kept with what is shown above: a reopened chat fills the view without reading them again
                            // (two windows, 284 KB, on a 64 kbit test link before, Dec 20).
                            keep_shown(kept_chats.as_deref(), &thread_id, &state);
                            dirty = true;
                            apply_chat(&qt, &chats, mine, vec![ChatChange::LoadingOlder(false)]);
                            continue;
                        }
                        if !ready && !older_out && (older_wanted || read_ahead) {
                            older_out = true;
                            spawn_window(&mut reads, oldest, false);
                        }
                    }
                    None if older_wanted => {
                        older_wanted = false;
                        apply_chat(&qt, &chats, mine, vec![ChatChange::LoadingOlder(false)]);
                    }
                    _ => {}
                }
            }
            tokio::select! {
                done = reads.join_next(), if !reads.is_empty() => match done {
                    Some(Ok(FileRead::Newest(read))) => {
                        newest_out = false;
                        if let Ok(read) = read {
                            if follow::put_newest(&mut state, read, &leaf) {
                                if state.gap().is_none() {
                                    keep_shown(kept_chats.as_deref(), &thread_id, &state);
                                }
                                dirty = true;
                            } else {
                                newest_due = true;
                            }
                        }
                    }
                    Some(Ok(FileRead::Gap { before, read })) => {
                        gap_out = false;
                        match read {
                            Ok((entries, has_older)) if state.gap() == Some(before.as_str()) => state.fill_gap(entries, has_older),
                            Ok(_) => {}
                            Err(_) => state.drop_above_gap(),
                        }
                        if state.gap().is_none() {
                            gap_reads = 0;
                            keep_shown(kept_chats.as_deref(), &thread_id, &state);
                        }
                        dirty = true;
                    }
                    Some(Ok(FileRead::Older { before, read })) => {
                        older_out = false;
                        match read {
                            Ok((entries, has_older)) => ahead = Some((before, entries, has_older)),
                            Err(error) => {
                                read_ahead = false;
                                if std::mem::take(&mut older_wanted) {
                                    apply_chat(
                                        &qt,
                                        &chats,
                                        mine,
                                        vec![ChatChange::LoadingOlder(false), ChatChange::Problem(format!("Older messages: {error}"))],
                                    );
                                }
                            }
                        }
                    }
                    Some(Ok(FileRead::Entry(entry))) => dirty |= state.replace_entry(entry),
                    Some(Ok(FileRead::Asks(listed))) => {
                        asks.restore(&listed);
                        dirty = true;
                    }
                    Some(Ok(FileRead::Agents(Some((live, ended, unread))))) => {
                        details.set_agents(&live, &ended, unread);
                        details_dirty = true;
                    }
                    Some(Ok(FileRead::Named(found))) => {
                        naming = false;
                        newest_due |= found.is_some();
                        file = found;
                        // One that got no name is asked for again at the next turn's end, and in a moment when an opened
                        // step waits for it: there may be no next turn, and the step said "Reading…" for good.
                        if let Some(file) = &file {
                            let wanted = std::mem::take(&mut wholes_wanted);
                            wholes_wanted = read_wholes(&mut reads, &connection, file, &state, wanted);
                        } else if !wholes_wanted.is_empty() {
                            naming = true;
                            let (connection, thread_id) = (Arc::clone(&connection), thread_id.clone());
                            reads.spawn_on(
                                async move {
                                    tokio::time::sleep(NAMED_AGAIN).await;
                                    named(connection, thread_id).await
                                },
                                runtime().handle(),
                            );
                        }
                    }
                    // Behind for longer than a slow link explains. One read again and still behind is not read again
                    // before a while: reading it is no help then.
                    Some(Ok(FileRead::Behind(at))) if caught_up.is_none_or(|then| then.elapsed() >= CATCH_UP_EVERY) => {
                        match at.as_str() {
                            "not-drawn" => dirty = true,
                            "lost" | "not-followed" => {
                                follow_chat(qt, shared, chats, Opened::Again(thread_id, file));
                                return;
                            }
                            _ => continue,
                        }
                        caught_up = Some(std::time::Instant::now());
                    }
                    Some(Ok(FileRead::Unread(id))) => {
                        let still = Arc::clone(&chats);
                        let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                            if still.load(Ordering::SeqCst) == mine {
                                session.step_unread(QString::from(id.as_str()));
                            }
                        });
                    }
                    Some(Ok(FileRead::Behind(_) | FileRead::Agents(None))) | Some(Err(_)) | None => {}
                },
                _ = say_shown.tick(), if connection.has_capability("host.shown-check") => {
                    let shown = drawn.load(Ordering::SeqCst).min(arrived);
                    let (connection, thread_id) = (Arc::clone(&connection), thread_id.clone());
                    reads.spawn_on(
                        async move {
                            let chats = json!([{ "threadId": thread_id, "shown": shown, "arrived": arrived }]);
                            let asked = json!({ "device": "omp-desktop", "chats": chats });
                            let answer = connection.call("A0.app", "reportShown", asked).await.unwrap_or_default();
                            FileRead::Behind(answer["behind"][0]["where"].as_str().unwrap_or_default().to_owned())
                        },
                        runtime().handle(),
                    );
                }
                event = events.recv() => {
                    let Some(event) = event else { break };
                    arrived = event.seq.max(arrived);
                    newest_due |= event.payload["kind"] == HISTORY_LOST && file.is_some();
                    state.hear(&event.payload, event.seq);
                    heard_person |= follow::is_the_persons(&event.payload);
                    turn_over |= follow::ends_turn(&event.payload);
                    // The turn of a message still shown as on its way never began: a command took it, its start failed (no
                    // model yet, a provider refusing), or Stop came first. A message that got no turn goes back to the box.
                    if event.payload["event"]["type"] == "prompt_result" {
                        let waiting = shared.sending.lock().unwrap().iter()
                            .find(|sending| sending.taken && sending.thread_id == thread_id)
                            .map(|sending| (sending.id, sending.text.trim_start().starts_with('/'), sending.is_in(&state)));
                        if let Some((id, command, held)) = waiting {
                            state.no_turn();
                            let result = &event.payload["event"];
                            // The chat holds the message, so what failed is its reply; a command was carried out. Neither
                            // goes back into the box (one refused at once stood in the chat and in the box, Dec 23).
                            let there = heard_person || held || command;
                            let why = match result["status"].as_str() {
                                _ if there => None,
                                Some("aborted") => Some("it was stopped before omp began".to_owned()),
                                Some("error") => {
                                    Some(result["error"]["message"].as_str().unwrap_or("omp could not begin").to_owned())
                                }
                                _ => None,
                            };
                            match why {
                                Some(why) => take_off(&qt, &shared, id, Some(why)),
                                None => land(&shared, |all| all.extract_if(.., |sending| sending.id == id).collect()),
                            }
                        }
                    }
                    if event.payload["event"]["type"] == "agent_start" {
                        shared.inbox.lock().unwrap().open_chat_ended(&thread_id, false);
                        send_notices(&qt, &shared, &thread_id, file.as_deref());
                    }
                    asks.apply(&event.payload);
                    details_dirty |= details.apply(&event.payload);
                    btw_dirty |= btw.apply(&event.payload);
                    let payload = &event.payload;
                    let event_data = &payload["event"];
                    match event_data["type"].as_str() {
                        Some("tool_execution_start") => {
                            if let (Some(id), Some(args)) = (event_data["toolCallId"].as_str(), event_data.get("args")) {
                                tool_args.insert(id.to_owned(), args.clone());
                            }
                        }
                        Some("tool_execution_end") => {
                            let id = event_data["toolCallId"].as_str().unwrap_or_default();
                            let args = tool_args.remove(id).unwrap_or(Value::Null);
                            if let Some(found) = plan_of(event_data, &args) {
                                proposal = found;
                                apply_chat(&qt, &chats, mine, vec![ChatChange::Proposal(proposal.to_string())]);
                            }
                        }
                        Some("ui_widget") => {
                            apply_widget_event(&mut widgets, event_data);
                            apply_chat(&qt, &chats, mine, vec![ChatChange::Widgets(json!(widgets).to_string())]);
                        }
                        _ => {}
                    }
                    dirty = true;
                    if attention.ends(&event.payload) {
                        shared.inbox.lock().unwrap().open_chat_ended(&thread_id, true);
                    }
                    if let Some(attention) = attention.take(&event.payload) {
                        if !shared.window_active.load(Ordering::SeqCst) || shared.hides_chat() {
                            open_outcome(&qt, &shared, &thread_id, file.as_deref(), &attention);
                        }
                        let folder = if folder.is_empty() { shared.chat_folder() } else { folder.clone() };
                        runtime().spawn(settled_notice(qt.clone(), folder, Arc::clone(&connection), attention));
                    }
                    if models::changes_model(&event.payload) {
                        let (qt, chats) = (qt.clone(), Arc::clone(&chats));
                        let (connection, thread_id) = (Arc::clone(&connection), thread_id.clone());
                        runtime().spawn(async move {
                            let (now, roles) = tokio::join!(
                                models::chat_state(&connection, &thread_id),
                                models::role_models(&connection, &thread_id)
                            );
                            let mut changes = vec![roles_change(roles.ok().flatten())];
                            if let Ok(now) = now {
                                changes.push(model_change(&now));
                            }
                            apply_chat(&qt, &chats, mine, changes);
                        });
                    }
                    if let Some(queue) = follow::queue_of(&event.payload) {
                        apply_chat(&qt, &chats, mine, vec![ChatChange::Queue(queue)]);
                    }
                    if models::changes_plan(&event.payload) {
                        let (qt, chats) = (qt.clone(), Arc::clone(&chats));
                        let (connection, thread_id) = (Arc::clone(&connection), thread_id.clone());
                        runtime().spawn(async move {
                            let plan = models::plan_mode(&connection, &thread_id).await;
                            apply_chat(&qt, &chats, mine, vec![plan_change(plan.ok())]);
                        });
                    }
                    // An Edit in any window moved where omp continues: the window is read from there. A new turn is
                    // written on at the file's end.
                    if let Some(next) = follow::leaf_change(&event.payload) {
                        let moved = next != leaf;
                        leaf = next;
                        newest_due |= moved && event.payload["event"]["type"] == "leaf_changed";
                    }
                    if follow::ends_turn(&event.payload) {
                        // Only what the file has after the newest entry shown comes, not the whole window again.
                        newest_due |= file.is_some();
                        // A new chat's file is written with omp's first reply.
                        if file.is_none() && !naming {
                            naming = true;
                            reads.spawn_on(named(Arc::clone(&connection), thread_id.clone()), runtime().handle());
                        }
                    }
                }
                command = asked.recv(), if commands_open => {
                    let command = match command {
                        Some(command) => command,
                        // The window's chat changed (its sender went with it): no more commands come.
                        None => {
                            commands_open = false;
                            continue;
                        }
                    };
                    match command {
                        // A message typed while a new chat was opening.
                        Command::Send(mut message) => {
                            if state.snapshot().working {
                                message.delivery = follow::Delivery::Steer;
                            } else {
                                state.expect_turn();
                                dirty = true;
                            }
                            send_next(message);
                            continue;
                        }
                        Command::OpenAgain => {
                            follow_chat(qt, shared, chats, Opened::Again(thread_id, file));
                            return;
                        }
                        Command::Sent { id, turn } => {
                            let there = shared.sending.lock().unwrap().iter().find(|sending| sending.id == id)
                                .is_none_or(|sending| sending.is_in(&state));
                            if turn && !there {
                                state.expect_turn();
                            }
                            dirty = true;
                            continue;
                        }
                        // omp took it, and its turn is over by the time that answer came.
                        Command::Taken if !state.snapshot().working => {
                            let taken = |sending: &mut Sending| sending.taken && sending.thread_id == thread_id;
                            land(&shared, |all| all.extract_if(.., taken).collect());
                            dirty = true;
                            continue;
                        }
                        Command::Taken => continue,
                        Command::ShowWhole(key) => {
                            state.show_whole(key);
                            dirty = true;
                            continue;
                        }
                        Command::CopyWhole(key) => {
                            copy_row(&qt, &state, &keys, shared.grouping(), &key);
                            continue;
                        }
                        Command::NoTurn => {
                            state.no_turn();
                            dirty = true;
                            continue;
                        }
                        Command::Answered(id) => {
                            dirty |= asks.remove(&id);
                            continue;
                        }
                        Command::Regroup | Command::Restatus => {
                            dirty = true;
                            continue;
                        }
                        Command::DismissNotice(_) | Command::SignedIn(_) => {
                            if matches!(&command, Command::DismissNotice(id) if state.is_services(*id)) {
                                shared.services.lock().unwrap().close();
                            }
                            let seqs = match &command {
                                Command::DismissNotice(id) => state.dismiss_notice(*id),
                                Command::SignedIn(name) => state.signed_in(name),
                                _ => Vec::new(),
                            };
                            if !seqs.is_empty() {
                                let (shared, asked) = (Arc::clone(&shared), json!({ "threadId": thread_id, "seqs": seqs }));
                                // A server that is older refuses, and brings it again.
                                runtime().spawn(async move { ask(&shared, "A0.chatSession", "closeNotice", asked).await });
                            }
                            dirty = true;
                            continue;
                        }
                        Command::Services => {
                            state.set_services(shared.services.lock().unwrap().of(&thread_id));
                            dirty = true;
                            continue;
                        }
                        Command::AllAgents => {
                            if details.unread() > 0 {
                                details.asking_agents();
                                ask_agents(&mut reads, &connection, &thread_id, file.as_deref(), true);
                            }
                            continue;
                        }
                        Command::ExpectShell(input) => {
                            state.expect_shell(&input);
                            continue;
                        }
                        Command::DismissToast(id) => {
                            state.dismiss_toast(id);
                            dirty = true;
                            continue;
                        }
                        Command::ClearSignIn => {
                            state.clear_sign_in();
                            dirty = true;
                            continue;
                        }
                        Command::Goal { op, objective, budget } => {
                            let mut params = json!({ "op": op });
                            if let Some(objective) = objective {
                                params["objective"] = json!(objective);
                            }
                            if let Some(budget) = budget {
                                params["token_budget"] = json!(budget);
                            }
                            let change = match models::request(&connection, &thread_id, "goal", params).await {
                                Ok(answer) => {
                                    details.set_goal(&answer["goal"]);
                                    vec![ChatChange::Details(details.view().to_string()), ChatChange::GoalProblem(String::new())]
                                }
                                Err(error) => vec![ChatChange::GoalProblem(error.to_string())],
                            };
                            apply_chat(&qt, &chats, mine, change);
                            continue;
                        }
                        Command::Edit(entry_id) => {
                            match follow::rewind(&connection, &thread_id, &entry_id).await {
                                Ok(Some((message, next))) => {
                                    leaf = next;
                                    if let Some(file) = &file {
                                        if let Ok((entries, has_older)) = follow::read_newest(&connection, file, &leaf).await {
                                            state.set_window(entries, has_older, false);
                                            dirty = true;
                                        }
                                    }
                                    GivenBack::of(&shared, &thread_id, vec![message]).to_box(&qt);
                                }
                                // omp turned it down: the box stays as it was.
                                Ok(None) => GivenBack::of(&shared, &thread_id, Vec::new()).to_box(&qt),
                                Err(error) => apply_chat(
                                    &qt,
                                    &chats,
                                    mine,
                                    vec![ChatChange::Problem(format!("Could not edit that message: {error}"))],
                                ),
                            }
                            continue;
                        }
                        whole @ (Command::Whole(_) | Command::WholeEntry(_)) => {
                            match &file {
                                Some(file) => wholes_wanted.extend(read_wholes(&mut reads, &connection, file, &state, [whole])),
                                None => {
                                    wholes_wanted.push(whole);
                                    if !naming {
                                        naming = true;
                                        reads.spawn_on(named(Arc::clone(&connection), thread_id.clone()), runtime().handle());
                                    }
                                }
                            }
                            continue;
                        }
                        Command::BtwRead => {
                            match models::request(&connection, &thread_id, "get_btw_history", json!({})).await {
                                Ok(answer) => {
                                    shared.last_shown().keep(&format!("btw {thread_id}"), &answer["records"]);
                                    btw.set_records(answer["records"].as_array().map_or(&[][..], Vec::as_slice));
                                    btw_problem = None;
                                }
                                Err(error) => {
                                    let why = older_server(&error, "answer side questions");
                                    btw_problem = Some(format!("Could not read the side questions: {why}"));
                                }
                            }
                            btw_dirty = true;
                            continue;
                        }
                        Command::BtwAsk { question, record_id } => {
                            let from_box = record_id.is_none();
                            let mut params = json!({ "question": question });
                            if let Some(id) = record_id {
                                params["recordId"] = json!(id);
                            }
                            let problem = match models::request(&connection, &thread_id, "btw", params).await {
                                Ok(answer) => {
                                    btw.asked(&answer["record"]);
                                    // A new topic from the message box shows at once.
                                    if let (true, Some(id)) = (from_box, answer["record"]["id"].as_str()) {
                                        btw.select(id);
                                    }
                                    btw_dirty = true;
                                    String::new()
                                }
                                Err(error) => older_server(&error, "answer side questions"),
                            };
                            let still = Arc::clone(&chats);
                            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                                if still.load(Ordering::SeqCst) == mine {
                                    session.btw_asked(from_box, QString::from(problem.as_str()));
                                }
                            });
                            continue;
                        }
                        Command::BtwCancel(id) => {
                            let asked = json!({ "recordId": id });
                            if let Err(error) = models::request(&connection, &thread_id, "btw_cancel", asked).await {
                                btw_problem = Some(format!("Could not stop the answer: {error}"));
                                btw_dirty = true;
                            }
                            continue;
                        }
                        Command::BtwSelect(id) => {
                            btw.select(&id);
                            btw_dirty = true;
                            continue;
                        }
                        Command::BtwShown(shown) => {
                            btw.set_shown(shown);
                            continue;
                        }
                        Command::Older => {
                            if file.is_some() && state.has_older() {
                                older_wanted = true;
                                apply_chat(&qt, &chats, mine, vec![ChatChange::LoadingOlder(true)]);
                            }
                        }
                    }
                }
                _ = tick.tick() => {
                    // omp's words about a side answer that goes on or ends while the panel is put away: the toast.
                    for text in btw.take_said() {
                        state.say(text);
                        dirty = true;
                    }
                    if btw_dirty {
                        btw_dirty = false;
                        apply_chat(&qt, &chats, mine, vec![ChatChange::SideQuestions(btw_view(&btw, &btw_problem))]);
                    }
                    if details_dirty {
                        details_dirty = false;
                        apply_chat(&qt, &chats, mine, vec![ChatChange::Details(details.view().to_string())]);
                    }
                    if dirty {
                        dirty = false;
                        if let (Some(file), false) = (&file, wholes_wanted.is_empty()) {
                            let wanted = std::mem::take(&mut wholes_wanted);
                            wholes_wanted = read_wholes(&mut reads, &connection, file, &state, wanted);
                        }
                        let busy = state.snapshot().working;
                        holds(&state);
                        working.store(busy, Ordering::SeqCst);
                        // The messages on their way that the chat holds now are drawn from it. One whose words an
                        // extension changed is known by the person's message that came.
                        let taken = |sending: &Sending| sending.taken && sending.thread_id == thread_id;
                        land(&shared, |all| {
                            let mut landed = omp_core::sending::settle(all, &thread_id, &state);
                            landed.extend(all.extract_if(.., |sending| turn_over && taken(sending)));
                            if heard_person && landed.is_empty() {
                                landed.extend(all.iter().position(taken).map(|at| all.remove(at)));
                            }
                            landed
                        });
                        (heard_person, turn_over) = (false, false);
                        apply_chat(
                            &qt,
                            &chats,
                            mine,
                            vec![
                                rows_change(&shared, &thread_id, &state, &mut keys),
                                ChatChange::Working(busy),
                                ChatChange::HasOlder(state.has_older()),
                                ChatChange::Asks(asks.view().to_string()),
                                ChatChange::Status(status_json(&state, &shared, &thread_id)),
                            ],
                        );
                        // Taken by the window's own thread after the rows: drawn once it gets here.
                        let drawn = Arc::clone(&drawn);
                        let _ = qt.on_window(move |_| drawn.store(arrived, Ordering::SeqCst));
                    }
                }
            }
        }
        // The link ended: the chat is followed again once it is back (`stay_connected`), and shows as it was meanwhile.
    });
    *shared.chat.lock().unwrap() = Some(OpenChat {
        thread_id, name, session_file, folder: open_folder, working, task: handle.abort_handle(), commands, link, open, newest,
        older,
    });
}

/// The name of a new chat until the server gives it an id (`omp_core::unsent`).
fn new_chat_name() -> String {
    static STARTED: LazyLock<i64> = LazyLock::new(now);
    static NEXT: AtomicU64 = AtomicU64::new(0);
    unsent::new_chat(&format!("{:x}-{:x}", *STARTED, NEXT.fetch_add(1, Ordering::SeqCst)))
}

/// A message on its way into a chat, as the transcript shows it: `at` when it was sent, `queue` the one it goes into when a
/// reply runs; a paused chat's is counted by the line above the box instead.
#[allow(clippy::too_many_arguments)]
fn on_its_way(
    id: u64,
    send_id: &str,
    thread_id: &str,
    text: &str,
    images: &[Value],
    at: i64,
    after: f64,
    queue: Option<&'static str>,
    paused: bool,
) -> Sending {
    let rows = if paused || queue.is_some() {
        String::new()
    } else {
        let mut one = ChatState::new(now);
        // As with older ones above it: the chat's own first row says when it began.
        one.set_window(vec![Sending::entry(id, text, images, at)], true, false);
        let rows = rows_json(&one, &mut HashMap::new(), false);
        rows.strip_prefix('[').and_then(|rows| rows.strip_suffix(']')).unwrap_or_default().to_owned()
    };
    Sending {
        id,
        send_id: send_id.to_owned(),
        thread_id: thread_id.to_owned(),
        text: text.to_owned(),
        images: images.to_vec(),
        after,
        taken: false,
        queue,
        rows,
    }
}

const KEYRING_WAITS: &str = "The key to your server is in this computer's keyring, which has not answered yet. If it asks for a \
                             password, enter it there.";

/// What the keyring answered last (the paired server), told to all who wait for it.
static KEYRING_ANSWER: LazyLock<tokio::sync::watch::Sender<Result<Option<SavedServer>, String>>> =
    LazyLock::new(|| tokio::sync::watch::Sender::new(Ok(None)));

/// The paired server, from the keyring. A locked one asks for its password, and one whose question was lost never answers:
/// `waiting` is told after 3 s, and from then on `reconnect_now` asks again. The first answer is for every window.
async fn saved_server(shared: &Shared, waiting: impl Fn()) -> Result<Option<SavedServer>, String> {
    let ask = || {
        tokio::spawn(async {
            let answer = match tokio::task::spawn_blocking(keystore::load).await {
                Ok(answer) => answer.map_err(|error| error.to_string()),
                Err(_) => Ok(None),
            };
            drop(KEYRING_ANSWER.send_replace(answer));
        });
    };
    let mut answer = KEYRING_ANSWER.subscribe();
    ask();
    if tokio::time::timeout(Duration::from_secs(3), answer.changed()).await.is_err() {
        waiting();
        loop {
            tokio::select! {
                _ = answer.changed() => break,
                () = shared.reconnect_now.notified() => ask(),
            }
        }
    }
    let answer = answer.borrow().clone();
    answer
}

impl qobject::Session {
    /// A new generation: older work stops at its next step.
    fn take_over(self: Pin<&mut Self>) -> (Qt, Arc<AtomicU64>, u64) {
        let generation = Arc::clone(&self.rust().generation);
        let mine = generation.fetch_add(1, Ordering::SeqCst) + 1;
        (self.qt_thread(), generation, mine)
    }

    fn handles(&self) -> (Arc<Shared>, Arc<AtomicU64>) {
        (Arc::clone(&self.rust().shared), Arc::clone(&self.rust().chat_generation))
    }

    /// Wakes the connection loop to retry now.
    pub fn reconnect_now(self: Pin<&mut Self>) {
        self.rust().shared.reconnect_now.notify_one();
    }

    pub fn start(mut self: Pin<&mut Self>) {
        if *self.another() {
            self.as_mut().stands_beside();
        }
        self.as_mut().set_state(QString::from("starting"));
        self.as_mut().set_app_version(QString::from(VERSION));
        self.as_mut().set_chat_state(QString::from("none"));
        // The look shown last: Settings and a change made before the server's is read start from it (`Theme` drew with it).
        if let Some(path) = omp_core::kept::state_file(omp_core::kept::LOOK) {
            self.as_mut().set_look_scope(QString::from(omp_core::kept::look_scope(&path)));
            if let Some(look) = omp_core::kept::shown_look(&path) {
                self.as_mut().show_look_here(&look);
            }
        }
        self.as_mut().rust_mut().rows = "[]".to_owned();
        self.as_mut().show_rows();
        let folded = chat_list::folded_file().map(|path| chat_list::read_folded(&path)).unwrap_or_default();
        self.as_mut().set_folded_sections(QString::from(Value::from(folded).to_string().as_str()));
        let unfolded = chat_list::unfolded_file().map(|path| chat_list::read_folded(&path)).unwrap_or_default();
        self.as_mut().set_unfolded_helpers(QString::from(Value::from(unfolded).to_string().as_str()));
        // Later launches reach the app through the socket (the first window listens, for all of them); the first
        // launch's link waits in its window until the server it names is connected.
        WINDOWS.lock().unwrap().push(self.qt_thread());
        SESSIONS.lock().unwrap().push((self.qt_thread(), Arc::downgrade(&self.rust().shared)));
        // This computer's agent access, followed once for the app; a later window gets what was last told.
        crate::access_hub::start();
        if let Some((listener, link)) = LAUNCH.lock().unwrap().take() {
            if let Some(listener) = listener {
                instance::listen(listener, |line| hand_to_window(&line));
            }
            if let Some(link) = link {
                // After the window's own items are made, so its handler hears it.
                let text = launch_text(&link);
                let _ = self.qt_thread().on_window(move |session: Pin<&mut qobject::Session>| {
                    session.activate_requested(QString::from(text.as_str()));
                });
            }
        }
        let (shared, chats) = self.handles();
        let relay_qt = self.qt_thread();
        let (qt, generation, mine) = self.take_over();
        runtime().spawn(async move {
            // Whether this computer can serve the app itself: the pairing screen offers it then.
            let here = tokio::task::spawn_blocking(|| local::running().is_some() || local::installed_command().is_some());
            let available = here.await.unwrap_or(false);
            apply(&qt, &generation, mine, vec![Change::LocalAvailable(available)]);
            let waiting = || apply(&qt, &generation, mine, vec![Change::Problem(KEYRING_WAITS.into())]);
            match saved_server(&shared, waiting).await {
                Ok(Some(mut saved)) => {
                    // What it showed last is there at once, also while its server is looked for below.
                    apply(&qt, &generation, mine, vec![Change::Problem(String::new()), Change::Server(saved.origin.clone())]);
                    // This computer's server may listen on another port since: its record says where; one that
                    // does not run is started.
                    if local::is_local_origin(&saved.origin) {
                        if let Ok(Ok(server)) = tokio::task::spawn_blocking(this_computers_server).await {
                            if server.origin != saved.origin {
                                saved.origin = server.origin;
                                apply(&qt, &generation, mine, vec![Change::Server(saved.origin.clone())]);
                            }
                        }
                    }
                    start_kept_relay(saved.origin.clone(), relay_qt.clone());
                    stay_connected(qt, shared, chats, generation, mine, saved).await;
                }
                Ok(None) => apply(&qt, &generation, mine, vec![Change::State("unpaired"), Change::Problem(String::new())]),
                Err(error) => apply(&qt, &generation, mine, vec![Change::State("unpaired"), Change::Problem(error)]),
            }
        });
    }

    pub fn start_log(mut self: Pin<&mut Self>, server: &QString) {
        self.as_mut().set_chat_state(QString::from("none"));
        self.as_mut().rust_mut().rows = "[]".to_owned();
        self.as_mut().show_rows();
        let (shared, _) = self.handles();
        shared.log_only.store(true, Ordering::SeqCst);
        *shared.connection.lock().unwrap() = None;
        let (qt, generation, mine) = self.take_over();
        runtime().spawn(borrow_links(qt, shared, generation, mine, server.to_string()));
    }

    pub fn relay_carry(mut self: Pin<&mut Self>, code: &QString) {
        let server = self.server().to_string();
        let Some(server) = server_origin(&server) else {
            self.as_mut().set_relay_problem(QString::from("Only a window showing a server at its address can carry this browser."));
            return;
        };
        let code = code.to_string().trim().to_owned();
        let Some(connection) = self.rust().shared.connection() else {
            self.as_mut().set_relay_problem(QString::from("The app's server is not connected."));
            return;
        };
        self.as_mut().set_relay_carrying(QString::from("starting"));
        self.as_mut().set_relay_problem(QString::default());
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let code = if code.is_empty() {
                match connection.call("A0.devices", "newCode", json!({})).await {
                    Ok(answer) => match answer["code"].as_str() {
                        Some(code) => code.to_owned(),
                        None => {
                            let _ = qt.on_window(|mut session: Pin<&mut qobject::Session>| {
                                session.as_mut().set_relay_carrying(QString::default());
                                session.as_mut().set_relay_problem(QString::from("The server did not return a pairing code."));
                            });
                            return;
                        }
                    },
                    Err(error) => {
                        let why = format!("Could not get a pairing code: {error}");
                        let _ = qt.on_window(move |mut session: Pin<&mut qobject::Session>| {
                            session.as_mut().set_relay_carrying(QString::default());
                            session.as_mut().set_relay_problem(QString::from(why.as_str()));
                        });
                        return;
                    }
                }
            } else { code };
            carry_relay(qt, server, Some(code), true).await;
        });
    }

    pub fn relay_stop(mut self: Pin<&mut Self>) {
        if let Some(carrier) = RELAY_CARRIER.lock().unwrap().take() { carrier.stop(); }
        if let Some(path) = relay_choice_file() { let _ = std::fs::remove_file(path); }
        self.as_mut().set_relay_carrying(QString::default());
        self.as_mut().set_relay_problem(QString::default());
    }
    /// Pairs with this computer's own server, started first when none runs: the launch token makes a one-time code
    /// on this computer, as `omp-app pair` does, and the app enters it itself.
    pub fn use_this_computer(mut self: Pin<&mut Self>) {
        self.as_mut().set_state(QString::from("pairing"));
        self.as_mut().set_problem(QString::default());
        let (shared, chats) = self.handles();
        let (qt, generation, mine) = self.take_over();
        runtime().spawn(async move {
            let back = |words: String| vec![Change::State("unpaired"), Change::Problem(words)];
            let server = match tokio::task::spawn_blocking(this_computers_server).await {
                Ok(Ok(server)) => server,
                Ok(Err(words)) => return apply(&qt, &generation, mine, back(words)),
                Err(_) => return apply(&qt, &generation, mine, back("This computer's server could not be found.".into())),
            };
            let code = match Pairing::new(&server.origin).new_code(&server.token).await {
                Ok(code) => code,
                Err(error) => return apply(&qt, &generation, mine, back(error.to_string())),
            };
            let key = match key_for_code(&server.origin, &code).await {
                Ok(key) => key,
                Err(words) => return apply(&qt, &generation, mine, back(words)),
            };
            keep_and_connect(qt, shared, chats, generation, mine, SavedServer { origin: server.origin, key }).await;
        });
    }

    /// Add a server: the code is entered while this window stays on the server it shows, so a wrong code, an expired one
    /// or an address that answers nothing is said in the dialog (`serverAddFailed`) and nothing else changes; a right one
    /// keeps the new server's key and opens it (`serverAdded`). Round 15: a wrong code dropped the window to the pairing
    /// screen, off the server it had.
    pub fn add_server(self: Pin<&mut Self>, address: &QString, code: &QString) {
        let qt = self.qt_thread();
        let Some(origin) = server_origin(&address.to_string()) else {
            self.server_add_failed(QString::from("That is not a server address."));
            return;
        };
        let code = code.to_string();
        runtime().spawn(async move {
            let _ = match key_for_code(&origin, &code).await {
                Err(words) => qt.on_window(move |session: Pin<&mut qobject::Session>| {
                    session.server_add_failed(QString::from(words.as_str()))
                }),
                Ok(key) => qt.on_window(move |session: Pin<&mut qobject::Session>| {
                    session.open_added_server(SavedServer { origin, key })
                }),
            };
        });
    }

    fn open_added_server(mut self: Pin<&mut Self>, saved: SavedServer) {
        self.as_mut().leave_shown_chat();
        let (shared, chats) = self.handles();
        let (qt, generation, mine) = self.as_mut().take_over();
        shared.folder.send_replace(String::new());
        self.as_mut().server_added();
        runtime().spawn(async move {
            apply(&qt, &generation, mine, std::iter::once(Change::Folder(String::new())).chain(no_threads()).collect());
            keep_and_connect(qt, shared, chats, generation, mine, saved).await;
        });
    }

    /// What the window showed of the server it leaves goes: the chat, its transcript, and the problem said.
    fn leave_shown_chat(mut self: Pin<&mut Self>) {
        let (shared, _) = self.handles();
        let chat = shared.chat.lock().unwrap().take();
        if let Some(chat) = chat {
            leave_messages(&shared, &chat);
            chat.task.abort();
        }
        recorder::place("");
        self.as_mut().leave_place();
        self.as_mut().set_chat_id(QString::default());
        self.as_mut().set_chat_folder(QString::default());
        self.as_mut().rust_mut().rows = "[]".to_owned();
        self.as_mut().show_rows();
        self.as_mut().set_chat_state(QString::from("none"));
        self.as_mut().clear_inchat();
        self.as_mut().set_state(QString::from("starting"));
        self.as_mut().set_problem(QString::default());
    }

    pub fn ask_to_pair(mut self: Pin<&mut Self>, address: &QString) {
        let Some(origin) = server_origin(&address.to_string()) else {
            self.as_mut().set_problem(QString::from("That is not a server address."));
            return;
        };
        self.as_mut().set_state(QString::from("pairing"));
        self.as_mut().set_problem(QString::default());
        let (shared, chats) = self.handles();
        let (qt, generation, mine) = self.take_over();
        runtime().spawn(async move {
            let back = |words: String| vec![Change::AskDigits(String::new()), Change::State("unpaired"), Change::Problem(words)];
            let pairing = Pairing::new(&origin);
            let asked = match pairing.ask(&device_name()).await {
                Ok(asked) => asked,
                Err(error) => return apply(&qt, &generation, mine, back(error.to_string())),
            };
            apply(&qt, &generation, mine, vec![Change::AskDigits(asked.code.clone())]);
            loop {
                tokio::time::sleep(Duration::from_secs(2)).await;
                // Cancelled, or another pairing took over: this request is left to run out on the server.
                if generation.load(Ordering::SeqCst) != mine {
                    return;
                }
                match pairing.claim(&asked.request_id).await {
                    Ok(Claimed::Waiting) => continue,
                    Ok(Claimed::Paired { key: Some(key), .. }) => {
                        apply(&qt, &generation, mine, vec![Change::AskDigits(String::new())]);
                        return keep_and_connect(qt, shared, chats, generation, mine, SavedServer { origin, key }).await;
                    }
                    Ok(Claimed::Paired { key: None, .. }) => {
                        return apply(&qt, &generation, mine, back(PairingError::Unknown.to_string()))
                    }
                    Ok(Claimed::Denied) => {
                        return apply(&qt, &generation, mine, back("A paired device said no to this one.".into()))
                    }
                    Ok(Claimed::Expired) => {
                        return apply(&qt, &generation, mine, back("Nobody allowed it in time: ask again.".into()))
                    }
                    // A failed check (the network) is tried again at the next one, as the web's page does.
                    Err(_) => continue,
                }
            }
        });
    }

    pub fn cancel_ask(mut self: Pin<&mut Self>) {
        let _ = self.as_mut().take_over();
        self.as_mut().set_ask_digits(QString::default());
        self.as_mut().set_state(QString::from("unpaired"));
    }

    pub fn pair_with_code(mut self: Pin<&mut Self>, address: &QString, code: &QString) {
        let Some(origin) = server_origin(&address.to_string()) else {
            self.as_mut().set_problem(QString::from("That is not a server address."));
            return;
        };
        let code = code.to_string();
        if code.trim().is_empty() {
            self.as_mut().set_problem(QString::from("Type the one-time code."));
            return;
        }
        self.as_mut().set_state(QString::from("pairing"));
        self.as_mut().set_problem(QString::default());
        let (shared, chats) = self.handles();
        let (qt, generation, mine) = self.take_over();
        runtime().spawn(async move {
            let back = |words: String| vec![Change::State("unpaired"), Change::Problem(words)];
            let key = match key_for_code(&origin, &code).await {
                Ok(key) => key,
                Err(words) => return apply(&qt, &generation, mine, back(words)),
            };
            keep_and_connect(qt, shared, chats, generation, mine, SavedServer { origin, key }).await;
        });
    }

    pub fn leave(self: Pin<&mut Self>) {
        self.rust().let_go();
    }

    pub fn read_servers(self: Pin<&mut Self>) {
        let qt = self.qt_thread();
        let current = self.server().to_string();
        runtime().spawn(async move {
            let servers = tokio::task::spawn_blocking(keystore::known).await.ok().and_then(Result::ok).unwrap_or_default();
            let listed: Vec<Value> = servers.iter().map(|known| json!({ "origin": known.origin, "name": known.name })).collect();
            let said = json!({ "current": current, "servers": listed }).to_string();
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.servers_read(QString::from(said.as_str())));
        });
    }

    pub fn switch_server(mut self: Pin<&mut Self>, origin: &QString) {
        let origin = origin.to_string();
        if origin == self.server().to_string() {
            return;
        }
        self.as_mut().leave_shown_chat();
        let (shared, chats) = self.handles();
        let (qt, generation, mine) = self.as_mut().take_over();
        shared.folder.send_replace(String::new());
        runtime().spawn(async move {
            let servers = tokio::task::spawn_blocking(keystore::known).await.ok().and_then(Result::ok).unwrap_or_default();
            let Some(known) = servers.into_iter().find(|known| known.origin == origin) else {
                return apply(&qt, &generation, mine, vec![Change::Problem("This computer no longer has that server's key.".into())]);
            };
            let mut saved = SavedServer { origin: known.origin, key: known.key };
            // This computer's server may listen on another port since: its record says where.
            if local::is_local_origin(&saved.origin) {
                if let Ok(Ok(server)) = tokio::task::spawn_blocking(this_computers_server).await {
                    saved.origin = server.origin;
                }
            }
            apply(&qt, &generation, mine, std::iter::once(Change::Folder(String::new())).chain(no_threads()).collect());
            keep_and_connect(qt, shared, chats, generation, mine, saved).await;
        });
    }

    pub fn rename_server(self: Pin<&mut Self>, origin: &QString, name: &QString) {
        let (origin, name) = (origin.to_string(), name.to_string());
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let _ = tokio::task::spawn_blocking(move || keystore::rename_known(&origin, &name)).await;
            let _ = qt.on_window(|session: Pin<&mut qobject::Session>| session.read_servers());
        });
    }

    pub fn forget_server(mut self: Pin<&mut Self>, origin: &QString) {
        let origin = origin.to_string();
        if origin == self.server().to_string() {
            let gone = origin.clone();
            runtime().spawn(async move {
                let _ = tokio::task::spawn_blocking(move || keystore::forget_known(&gone)).await;
            });
            self.as_mut().forget();
            return;
        }
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let _ = tokio::task::spawn_blocking(move || keystore::forget_known(&origin)).await;
            let _ = qt.on_window(|session: Pin<&mut qobject::Session>| session.read_servers());
        });
    }

    pub fn check_server(self: Pin<&mut Self>, origin: &QString) {
        let origin = origin.to_string();
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let answers = omp_core::origin::answers(&origin).await;
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                session.server_checked(QString::from(origin.as_str()), answers)
            });
        });
    }

    pub fn forget(mut self: Pin<&mut Self>) {
        let (shared, _) = self.handles();
        let chat = shared.chat.lock().unwrap().take();
        if let Some(chat) = chat {
            leave_messages(&shared, &chat);
            chat.task.abort();
        }
        recorder::place("");
        self.as_mut().leave_place();
        self.as_mut().set_chat_id(QString::default());
        self.as_mut().set_chat_folder(QString::default());
        self.as_mut().rust_mut().rows = "[]".to_owned();
        self.as_mut().show_rows();
        self.as_mut().set_chat_state(QString::from("none"));
        self.as_mut().clear_inchat();
        let (qt, generation, mine) = self.as_mut().take_over();
        shared.folder.send_replace(String::new());
        runtime().spawn(async move {
            let result = tokio::task::spawn_blocking(keystore::forget).await;
            let mut changes = vec![
                Change::State("unpaired"),
                Change::Server(String::new()),
                Change::Folder(String::new()),
                Change::ServerHome(String::new()),
                Change::FolderNotice(String::new()),
            ];
            changes.extend(no_threads());
            if let Ok(Err(error)) = result {
                changes.push(Change::Problem(error.to_string()));
            }
            apply(&qt, &generation, mine, changes);
        });
    }

    /// Opens a chat of the list in the window, by its file when that is known.
    fn follow_saved(mut self: Pin<&mut Self>, id: &str, file: &str) {
        let another = self.rust().shared.chat.lock().unwrap().as_ref().is_none_or(|chat| chat.thread_id != id);
        if another {
            let left = self.box_key();
            self.as_mut().leave_attachments(left);
        }
        recorder::noted("opens chat");
        recorder::place(id);
        self.as_mut().chat_opens(id, file);
        self.as_mut().set_fresh(false);
        self.as_mut().set_chat_id(QString::from(id));
        if another {
            self.as_mut().take_attachments(id);
        }
        self.as_mut().rust_mut().rows = "[]".to_owned();
        self.as_mut().show_rows();
        self.as_mut().set_working(false);
        self.as_mut().set_has_older(false);
        self.as_mut().set_loading_older(false);
        self.as_mut().set_asks(QString::from("[]"));
        self.as_mut().set_chat_status(QString::default());
        self.as_mut().clear_inchat();
        self.as_mut().clear_details();
        self.as_mut().clear_controls();
        self.as_mut().show_kept_model_line(id);
        let (shared, chats) = self.handles();
        follow_chat(self.qt_thread(), shared, chats, Opened::Saved(id.to_owned(), (!file.is_empty()).then(|| file.to_owned())));
        self.as_mut().chat_switched();
        self.as_mut().switch_draft(Some(id));
        self.as_mut().inbox_seen();
    }

    /// Try again: the saved chat opens again; a new chat whose omp could not start (it has no id yet) starts again, with
    /// what its box holds. It opened an empty id before, which the server refuses ("Too small … at threadId"), so it
    /// stayed failed (round 16).
    pub fn reopen(self: Pin<&mut Self>) {
        let open = self.rust().shared.chat.lock().unwrap().as_ref().map(|chat| (chat.thread_id.clone(), chat.session_file.clone()));
        match open {
            Some((id, file)) if !id.is_empty() => {
                self.follow_saved(&id, &file.unwrap_or_default())
            }
            _ => {
                let (shared, chats) = self.handles();
                follow_chat(self.qt_thread(), shared, chats, Opened::New(None));
            }
        }
    }

    /// A new chat, open at once as the web app's New chat is (omp starts, so its model can be picked before the first
    /// message), in the chosen folder.
    fn start_new_chat(mut self: Pin<&mut Self>) {
        self.as_mut().new_chat_opens();
        self.as_mut().set_fresh(true);
        self.as_mut().clear_window();
        self.as_mut().take_begun();
        let key = self.box_key();
        self.as_mut().take_attachments(&key);
        self.as_mut().show_kept_model_line(kept::NEW_CHAT);
        let (shared, chats) = self.handles();
        follow_chat(self.qt_thread(), shared, chats, Opened::New(None));
        // What waited in the chat left is not this one's.
        self.as_mut().show_rows();
        self.as_mut().show_queue();
        self.as_mut().chat_switched();
        self.as_mut().switch_draft(None);
    }

    /// Nothing of the chat shown is left in the window.
    fn clear_window(mut self: Pin<&mut Self>) {
        recorder::place("");
        // What the box holds belongs to the chat it was for; with none open, it goes with the new chat's first message.
        if self.rust().shared.chat.lock().unwrap().is_some() {
            let left = self.box_key();
            self.as_mut().leave_attachments(left);
        }
        self.as_mut().set_chat_id(QString::default());
        self.as_mut().rust_mut().rows = "[]".to_owned();
        self.as_mut().show_rows();
        self.as_mut().set_chat_state(QString::from("none"));
        self.as_mut().set_chat_problem(QString::default());
        self.as_mut().set_working(false);
        self.as_mut().set_has_older(false);
        self.as_mut().set_loading_older(false);
        self.as_mut().set_asks(QString::from("[]"));
        self.as_mut().set_chat_status(QString::default());
        self.as_mut().clear_inchat();
        self.as_mut().clear_details();
        self.as_mut().clear_controls();
    }

    /// The box's model line from its first frame: what `thread` (`kept::NEW_CHAT` for a new chat) last showed whole,
    /// until its state says otherwise.
    fn show_kept_model_line(mut self: Pin<&mut Self>, thread: &str) {
        if let Some(line) = kept::state_file(kept::MODEL_LINES).and_then(|path| kept::model_line(&path, thread)) {
            self.as_mut().set_model(QString::from(line.model.as_str()));
            self.as_mut().set_thinking(QString::from(line.thinking.as_str()));
            self.as_mut().set_role(QString::from(line.role.as_str()));
        }
    }

    /// The message box's controls before the next chat names its model, role and plan mode; its commands are read
    /// again for it (a folder's skills and prompts are its own).
    fn clear_controls(mut self: Pin<&mut Self>) {
        self.as_mut().set_model(QString::default());
        self.as_mut().set_thinking(QString::default());
        self.as_mut().set_role(QString::default());
        self.as_mut().set_roles(QString::from("[]"));
        self.as_mut().set_plan(QString::default());
        self.as_mut().set_commands(QString::default());
        self.as_mut().rust_mut().omp_queue = Value::Null;
        self.as_mut().show_queue();
    }

    pub fn send(self: Pin<&mut Self>, text: &QString, follow_up: bool) {
        self.send_message(text.to_string(), Vec::new(), Vec::new(), follow_up);
    }

    pub fn take_queued(self: Pin<&mut Self>, message: &QString, queue: &QString) {
        let (message, queue) = (message.to_string(), queue.to_string());
        let (shared, chats) = self.handles();
        let open = shared.chat.lock().unwrap().as_ref().map(|chat| chat.thread_id.clone());
        let Some(thread_id) = open.filter(|id| !id.is_empty()) else { return };
        // One still on its way is taken once omp has it (`send_shown`).
        let on_its_way = shared.sending.lock().unwrap().iter().rev()
            .find(|sending| sending.thread_id == thread_id && sending.queue == Some(queue.as_str()) && sending.text == message)
            .map(|sending| sending.id);
        let wanted = WantedBack { id: on_its_way.unwrap_or_default(), queue, chats };
        if on_its_way.is_some() {
            *shared.wanted_back.lock().unwrap() = Some(wanted);
            return;
        }
        let qt = self.qt_thread();
        runtime().spawn(async move { take_back(&qt, &shared, &thread_id, &message, wanted).await });
    }

    /// Sends `text` with `images` (omp's image blocks) to the open chat, a new chat when none is open, as a follow-up
    /// with `follow_up` while omp works; the box's attachments `sent` (their ids) leave the box once the message is sent,
    /// or handed to a chat still opening.
    fn send_message(mut self: Pin<&mut Self>, text: String, images: Vec<Value>, sent: Vec<u32>, follow_up: bool) {
        if text.trim().is_empty() && images.is_empty() {
            return;
        }
        let (shared, chats) = self.handles();
        self.as_mut().set_chat_problem(QString::default());
        let (open, chat) = {
            let open = shared.chat.lock().unwrap();
            let chat = open.as_ref().map(|chat| if chat.thread_id.is_empty() { &chat.name } else { &chat.thread_id }.clone());
            let open = open.as_ref().map(|chat| {
                (chat.thread_id.clone(), chat.working.load(Ordering::SeqCst), chat.commands.clone(), chat.session_file.clone())
            });
            (open, chat.unwrap_or_else(new_chat_name))
        };
        let delivery = match (&open, follow_up) {
            (Some((_, true, ..)), true) => follow::Delivery::FollowUp,
            (Some((_, true, ..)), false) => follow::Delivery::Steer,
            _ => follow::Delivery::Prompt,
        };
        let thread_id = open.as_ref().map(|(thread_id, ..)| thread_id.clone()).unwrap_or_default();
        let message = self.as_mut().shows(&thread_id, chat, text, images, delivery);
        // Its pictures go on though they leave the box, which is free for the next one from here on; a message that does
        // not go comes back into it.
        pictures_ahead(&shared.server.lock().unwrap()).claim(&message.images);
        self.as_mut().let_go_of(&sent);
        match open {
            Some((_, working, commands, file)) if !thread_id.is_empty() => {
                if !working {
                    if let Some(chat) = shared.chat.lock().unwrap().as_ref() {
                        chat.working.store(true, Ordering::SeqCst);
                    }
                }
                let _ = commands.send(Command::Sent { id: message.id, turn: !working });
                send_in_line(self.qt_thread(), &shared, thread_id, file, message);
            }
            // A new chat still opening: the message goes once it is open. One that could not open takes nothing any more:
            // the message opens it again.
            Some((_, _, commands, _)) => {
                let sent = commands.send(Command::Send(message));
                if let Err(tokio::sync::mpsc::error::SendError(Command::Send(message))) = sent {
                    shared.chat.lock().unwrap().take();
                    follow_chat(self.qt_thread(), shared, chats, Opened::New(Some(message)));
                }
            }
            None => follow_chat(self.qt_thread(), shared, chats, Opened::New(Some(message))),
        }
    }

    /// Shows a message in its chat from now on, as on its way (`send_shown`). A paused chat's are counted by its line
    /// above the box instead.
    fn shows(
        mut self: Pin<&mut Self>,
        thread_id: &str,
        chat: String,
        text: String,
        images: Vec<Value>,
        delivery: follow::Delivery,
    ) -> Message {
        let shared = Arc::clone(&self.rust().shared);
        let id = shared.next_sending.fetch_add(1, Ordering::SeqCst) + 1;
        let paused =
            serde_json::from_str::<Value>(&self.chat_status().to_string()).is_ok_and(|status| !status["pausedAt"].is_null());
        let at = now();
        let queue = delivery.queue().filter(|_| !paused);
        let send_id = follow::new_send_id();
        let after = shared.chat.lock().unwrap().as_ref()
            .map_or_else(|| omp_core::sending::copy_after(None, false, at), |chat| chat.copy_after(at));
        let shown = on_its_way(id, &send_id, thread_id, &text, &images, at, after, queue, paused);
        shared.sending.lock().unwrap().push(shown);
        UNSENT.hold(Unsent {
            send_id: send_id.clone(),
            server: self.server().to_string(),
            chat: chat.clone(),
            starts: thread_id.is_empty() || self.rust().is_new_chat(),
            folder: shared.folder.borrow().clone(),
            text: text.clone(),
            images: images.clone(),
            at: at.max(0) as u64,
            after,
        });
        keep_unsent();
        if thread_id.is_empty() {
            self.as_mut().new_chat_goes(&chat);
        }
        self.as_mut().show_rows();
        self.as_mut().show_queue();
        Message { id, send_id, chat, text, images, delivery }
    }

    /// What waits over the box: omp's queue, with the messages on their way into it.
    fn show_queue(self: Pin<&mut Self>) {
        let chat = self.chat_id().to_string();
        let shown = {
            let rust = self.rust();
            let sending = rust.shared.sending.lock().unwrap();
            let notices = UNSENT.waiting_in(same_server(&rust.shared.server.lock().unwrap()), &chat);
            omp_core::queued::rows(&rust.omp_queue, &notices, sending.iter().filter(|sending| sending.thread_id == chat))
        };
        self.set_queue(QString::from(shown.as_str()));
    }

    /// The open chat's rows as the list draws them, with the messages on their way into it.
    fn show_rows(mut self: Pin<&mut Self>) {
        let chat = self.chat_id().to_string();
        let shown = {
            let rust = self.rust();
            let sending = rust.shared.sending.lock().unwrap();
            let landed = rust.shared.landed.lock().unwrap();
            let mut going: Vec<&Sending> = landed.iter().chain(sending.iter()).filter(|sending| sending.thread_id == chat).collect();
            going.sort_by_key(|sending| sending.id);
            omp_core::sending::with_rows(&rust.rows, going.into_iter())
        };
        self.as_mut().set_transcript(QString::from(shown.as_str()));
        self.chat_has_rows();
    }

    pub fn load_older(self: Pin<&mut Self>) {
        if self.rust().loading_older || !self.rust().has_older {
            return;
        }
        if self.ask_log(LogAsk::Older) {
            return;
        }
        let opening = match self.rust().shared.chat.lock().unwrap().as_ref() {
            Some(chat) if !chat.open.load(Ordering::SeqCst) => {
                chat.older.ask();
                true
            }
            Some(chat) => {
                let _ = chat.commands.send(Command::Older);
                false
            }
            None => false,
        };
        if opening {
            self.set_loading_older(true);
        }
    }

    pub fn answer(self: Pin<&mut Self>, id: &QString, answer: &QString) {
        let id = id.to_string();
        let Ok(answer) = serde_json::from_str::<Value>(&answer.to_string()) else { return };
        let (shared, chats) = self.handles();
        let Some(thread_id) = shared.chat_id() else { return };
        let qt = self.qt_thread();
        runtime().spawn(async move {
            // Asked again over the next link when the answer was lost with this one, as the web's (`again.rs`).
            let mut lost = false;
            let taken = loop {
                let connection = match link_for(&shared, &thread_id, follow::SEND_WITHIN).await {
                    Ok(connection) => connection,
                    Err(why) => break Err(why),
                };
                match follow::answer(&connection, &thread_id, &id, answer.clone()).await {
                    Ok(()) => break Ok(()),
                    Err(CallError::Ended(_)) => lost = true,
                    // omp has it: it waits for no answer to this any more.
                    Err(CallError::App(error)) if lost && error.code == "not_found" => break Ok(()),
                    Err(error) => break Err(error.to_string()),
                }
            };
            match taken {
                Ok(()) => tell_chat(&shared, &thread_id, Command::Answered(id)),
                Err(why) => say_in_chat(&qt, &shared, &chats, &thread_id, format!("Not sent: {why}")),
            }
        });
    }

    pub fn stop(mut self: Pin<&mut Self>) {
        let (shared, chats) = self.handles();
        let open = shared.chat.lock().unwrap().as_ref().map(|chat| chat.thread_id.clone());
        let Some(thread_id) = open.filter(|id| !id.is_empty()) else { return };
        let qt = self.qt_thread();
        // Said from the press on: over a slow link the reply goes on for a while (the owner, Dec 22).
        *shared.stopping.lock().unwrap() = thread_id.clone();
        if let Ok(mut status) = serde_json::from_str::<Value>(&self.chat_status().to_string()) {
            say_stopping(&mut status);
            self.as_mut().set_chat_status(QString::from(status.to_string().as_str()));
        }
        let over = {
            let (shared, id) = (Arc::clone(&shared), thread_id.clone());
            move || {
                let mut stopping = shared.stopping.lock().unwrap();
                if *stopping == id {
                    stopping.clear();
                    drop(stopping);
                    restatus(&shared);
                }
            }
        };
        let server = shared.server.lock().unwrap().clone();
        // What waits in this app's own line has not gone out: it would begin a reply after the Stop. It comes into the box
        // behind what omp gives back, being written later, and also when the Stop fails.
        let waited = UNSENT.stop(same_server(&server), &thread_id);
        keep_unsent();
        runtime().spawn(async move {
            let id = thread_id.as_str();
            let give_back = |mut messages: Vec<Value>| {
                let back = GivenBack::of(&shared, id, Vec::new());
                let _ = qt.on_window(move |mut session: Pin<&mut qobject::Session>| {
                    no_longer_sending(&waited);
                    messages.extend(UNSENT.take_stopped(&waited).into_iter().map(|one| json!({ "text": one.text, "images": one.images })));
                    keep_unsent();
                    session.as_mut().show_queue();
                    if !messages.is_empty() {
                        GivenBack { messages, ..back }.to_box_from(session);
                    }
                });
            };
            let sent = once(&shared, &server, "stop", "host.send-once", None, |connection, send_id| async move {
                follow::stop(&connection, id, send_id.as_deref()).await
            });
            let stopped = match tokio::time::timeout(STOP_WITHIN, sent).await {
                Ok(stopped) => stopped.map(|(messages, _)| messages.as_array().cloned().unwrap_or_default()),
                Err(_) => Err("the app's server did not answer".to_owned()),
            };
            match stopped {
                Ok(messages) => {
                    give_back(after_stop(&shared, id, messages));
                }
                Err(error) => {
                    give_back(Vec::new());
                    over();
                    return say_in_chat(&qt, &shared, &chats, id, format!("Could not stop: {error}"));
                }
            }
            // The reply's end takes it off (`status_json`); one that goes on all the same says so again.
            runtime().spawn(async move {
                tokio::time::sleep(Duration::from_secs(5)).await;
                over();
            });
        });
    }

    pub fn show_whole(self: Pin<&mut Self>, key: &QString) {
        if !self.ask_log(LogAsk::ShowWhole(key.to_string())) {
            self.tell_chat(Command::ShowWhole(key.to_string()));
        }
    }

    pub fn copy_whole(self: Pin<&mut Self>, key: &QString) {
        if !self.ask_log(LogAsk::CopyWhole(key.to_string())) {
            self.tell_chat(Command::CopyWhole(key.to_string()));
        }
    }

    /// Asks something of the log this session shows; false for a session of chats.
    fn ask_log(&self, ask: LogAsk) -> bool {
        self.rust().shared.agent_log.lock().unwrap().as_ref().is_some_and(|log| log.asks.send(ask).is_ok())
    }

    pub fn read_entry(self: Pin<&mut Self>, id: &QString) {
        self.tell_chat(Command::WholeEntry(id.to_string()));
    }

    pub fn read_whole(self: Pin<&mut Self>, call_id: &QString) {
        let id = call_id.to_string();
        self.tell_or(Command::Whole(id.clone()), move |session, _| session.step_unread(QString::from(id.as_str())));
    }

    pub fn edit(self: Pin<&mut Self>, entry_id: &QString) {
        self.tell_or(Command::Edit(entry_id.to_string()), |session, why| {
            session.set_chat_problem(QString::from(format!("Could not edit that message: {why}").as_str()));
        });
    }

    /// Does something of the open chat's on the server, over the link there is or the next one (`link_for`): what `act`
    /// brings shows while the chat is still the one open, and `failed` what stands there when no link comes.
    fn act_in_chat<Acting>(
        self: Pin<&mut Self>,
        failed: impl FnOnce(String) -> ChatChange + Send + 'static,
        act: impl FnOnce(Arc<Connection>, String) -> Acting + Send + 'static,
    ) where
        Acting: std::future::Future<Output = Vec<ChatChange>> + Send + 'static,
    {
        let (shared, chats) = self.handles();
        let Some(thread_id) = shared.chat_id() else { return };
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let changes = match link_for(&shared, &thread_id, ACT_WITHIN).await {
                Ok(connection) => act(connection, thread_id.clone()).await,
                Err(why) => vec![failed(why)],
            };
            change_chat(&qt, &shared, &chats, &thread_id, changes);
        });
    }

    /// The open chat's id and the link, for what is read as a menu opens.
    fn chat_link(&self) -> Option<(String, Arc<Connection>)> {
        let shared = &self.rust().shared;
        Some((shared.chat_id()?, shared.connection()?))
    }

    pub fn model_name(&self, provider: &QString, id: &QString) -> QString {
        let (provider, id) = (provider.to_string(), id.to_string());
        let menu = self.rust().shared.menu.lock().unwrap();
        let named = menu.models.iter().find(|model| model.id == id && (provider.is_empty() || model.provider == provider));
        QString::from(named.map(|model| model.name.as_str()).unwrap_or_default())
    }

    pub fn open_model_menu(mut self: Pin<&mut Self>) {
        let shared = Arc::clone(&self.rust().shared);
        let link = self.chat_link();
        // The menu shows the list it showed last until the read answers, and says that it is checking.
        let shown = {
            let mut data = shared.menu.lock().unwrap();
            data.query.clear();
            data.checking = link.is_some();
            menu_json(&data)
        };
        self.as_mut().set_model_menu(QString::from(shown.as_str()));
        let Some((thread_id, connection)) = link else { return };
        let qt = self.qt_thread();
        let (chats, mine) = (Arc::clone(&self.rust().chat_generation), self.rust().chat_generation.load(Ordering::SeqCst));
        runtime().spawn(async move {
            // omp's roles are read again too: another chat or omp's terminal may have changed them.
            let roles = async {
                if let Ok(Some(roles)) = models::role_models(&connection, &thread_id).await {
                    apply_chat(&qt, &chats, mine, vec![roles_change(Some(roles))]);
                }
            };
            let list = async {
                read_menu(&shared, &connection, &thread_id).await;
                let text = menu_json(&shared.menu.lock().unwrap());
                let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                    session.set_model_menu(QString::from(text.as_str()));
                });
            };
            tokio::join!(roles, list);
        });
    }

    pub fn find_models(self: Pin<&mut Self>, query: &QString) {
        let text = {
            let mut data = self.rust().shared.menu.lock().unwrap();
            data.query = query.to_string();
            menu_json(&data)
        };
        self.set_model_menu(QString::from(text.as_str()));
    }

    pub fn choose_model(self: Pin<&mut Self>, provider: &QString, id: &QString) {
        let model = ChatModel { provider: provider.to_string(), id: id.to_string(), name: String::new() };
        self.act_in_chat(could_not_change, move |connection, thread_id| async move {
            let changed = async {
                models::set_model(&connection, &thread_id, &model).await?;
                // omp's state names the model and the level the model now has.
                models::chat_state(&connection, &thread_id).await
            };
            match changed.await {
                Ok(now) => vec![model_change(&now)],
                Err(error) => vec![could_not_change(error)],
            }
        });
    }

    pub fn star_model(self: Pin<&mut Self>, key: &QString) {
        self.mark_model(key.to_string(), true);
    }

    pub fn hide_model(self: Pin<&mut Self>, key: &QString) {
        self.mark_model(key.to_string(), false);
    }

    /// Runs a list action on the server; a failure is said as `could` ("Could not delete it: why"), a success as
    /// `done` when there is one. The list follows by itself through its events.
    fn list_action<F, Fut>(&self, could: &'static str, done: Option<String>, action: F)
    where
        F: FnOnce(Arc<Shared>) -> Fut + Send + 'static,
        Fut: std::future::Future<Output = Result<(), String>> + Send + 'static,
    {
        let shared = Arc::clone(&self.rust().shared);
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let said = match action(shared).await {
                Ok(()) => done.map(|text| (text, false)),
                Err(why) => Some((format!("{could}: {why}"), true)),
            };
            if let Some((text, problem)) = said {
                let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                    session.list_said(QString::from(text.as_str()), problem);
                });
            }
        });
    }

    pub fn fold_section(self: Pin<&mut Self>, label: &QString) {
        let Some(path) = chat_list::folded_file() else { return };
        let folded = chat_list::toggle_folded(&path, &label.to_string());
        self.set_folded_sections(QString::from(Value::from(folded).to_string().as_str()));
    }

    pub fn fold_helpers(self: Pin<&mut Self>, chat: &QString) {
        let Some(path) = chat_list::unfolded_file() else { return };
        let unfolded = chat_list::toggle_helpers(&path, &chat.to_string());
        self.set_unfolded_helpers(QString::from(Value::from(unfolded).to_string().as_str()));
    }

    pub fn follow_helpers(&self, chats: &QString) {
        let chats: Vec<String> = serde_json::from_str(&chats.to_string()).unwrap_or_default();
        let streams: Vec<String> = chats.iter().map(|chat| chat_status(chat)).collect();
        let left = self.rust().chat_hub.lock().unwrap().only_helpers_of(&streams);
        let Some(connection) = self.rust().shared.connection() else { return };
        for stream in left {
            connection.unsubscribe(&stream);
        }
        for chat in chats {
            self.follow_chat(Panel::Helpers, chat, Arc::clone(&connection));
        }
    }

    pub fn read_all_agents(&self) {
        if let Some(chat) = self.rust().shared.chat.lock().unwrap().as_ref() {
            let _ = chat.commands.send(Command::AllAgents);
        }
    }

    pub fn set_pinned(self: Pin<&mut Self>, id: &QString, pinned: bool) {
        let id = id.to_string();
        let qt = self.qt_thread();
        let generation = Arc::clone(&self.rust().generation);
        let mine = generation.load(Ordering::SeqCst);
        let shared = Arc::clone(&self.rust().shared);
        let presses = shared.list.lock().unwrap().presses();
        // One after another: each names the revision the one before it made, and two at once were refused.
        let turn = presses.lock().unwrap().press(&id, pinned, "pins");
        publish_chat_list(&qt, &shared, &generation, mine);
        runtime().spawn(async move {
            let set = |revision: Option<String>| {
                let args = json!({ "sessionId": id, "pinned": pinned, "expectedRevision": revision });
                ask(&shared, PINS, "set", args)
            };
            let sending = async {
                let revision = shared.list.lock().unwrap().pin_revision().map(str::to_owned);
                let result = match set(revision).await {
                    // Pinned elsewhere meanwhile (omp's terminal, another window): read the pins again and try once more.
                    Err(CallError::App(error)) if error.code == "conflict" => {
                        let listed = ask(&shared, PINS, "list", json!({})).await?;
                        shared.list.lock().unwrap().read_pins(&listed);
                        set(listed["revision"].as_str().map(str::to_owned)).await
                    }
                    other => other,
                }?;
                shared.list.lock().unwrap().pinned(&id, &result);
                Ok(())
            };
            let said = |answer: Result<(), CallError>| {
                if let Err(why) = answer {
                    let text = format!("Could not change the pin: {why}");
                    let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.list_said(QString::from(text.as_str()), true));
                }
                std::future::ready(())
            };
            pressed::send(&presses, turn, sending, said, || publish_chat_list(&qt, &shared, &generation, mine)).await;
        });
    }

    pub fn rename_chat(self: Pin<&mut Self>, id: &QString, name: &QString) {
        let (id, name) = (id.to_string(), name.to_string().trim().to_owned());
        if name.is_empty() {
            return;
        }
        self.list_action("Could not rename it", None, move |shared| async move {
            let saved = ask(&shared, "A0.chatSession", "rename", json!({ "threadId": id, "name": name })).await;
            let mut list = shared.list.lock().unwrap();
            match saved {
                // Deleted meanwhile, which ends the omp that was saving the name.
                Err(_) if list.is_leaving(&id) => Ok(()),
                Err(why) => Err(why.to_string()),
                Ok(_) => {
                    list.renamed(&id, &name);
                    Ok(())
                }
            }
        });
    }

    pub fn stop_running(self: Pin<&mut Self>, id: &QString) {
        let id = id.to_string();
        self.list_action("Could not stop it", None, move |shared| async move {
            ask(&shared, RUNNING, "stop", json!({ "threadId": id })).await.map(|_| ()).map_err(|e| e.to_string())
        });
    }

    pub fn delete_chat(self: Pin<&mut Self>, id: &QString) {
        let id = id.to_string();
        let qt = self.qt_thread();
        let generation = Arc::clone(&self.rust().generation);
        let mine = generation.load(Ordering::SeqCst);
        let shared = Arc::clone(&self.rust().shared);
        let leaving = shared.list.lock().unwrap().leaving();
        let turn = leaving.lock().unwrap().press(&id, (), &id);
        // A start before the list is read again must not show it either.
        let draw = move |qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>| {
            publish_chat_list(qt, shared, generation, mine);
            keep_rows(shared);
        };
        draw(&qt, &shared, &generation);
        place::chat_goes(&id);
        runtime().spawn(async move {
            let sending = async {
                let Some((file, folder)) =
                    shared.list.lock().unwrap().saved_file(&id).map(|(file, folder)| (file.to_owned(), folder.to_owned()))
                else {
                    return Err("the list no longer has it.".to_owned());
                };
                // The chat's own folder is the one whose listing returns its file, so the server checks it there.
                match ask(&shared, SESSION_FILES, "deleteSession", json!({ "folder": folder, "sessionFile": file })).await {
                    // Gone already: deleted from another device, or here and the answer was lost.
                    Err(CallError::App(error)) if error.code == "not_found" => {}
                    other => drop(other.map_err(|error| error.to_string())?),
                }
                shared.list.lock().unwrap().removed(&id);
                Ok(())
            };
            let said = |answer: Result<(), String>| async {
                if let Err(why) = answer {
                    let text = format!("Could not delete it: {why}");
                    let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.list_said(QString::from(text.as_str()), true));
                    return;
                }
                place::chat_is_gone(&id);
                // A list read while it was still there may be on its way: the row stays away until one read after it is in.
                if let Some(connection) = shared.connection() {
                    let folder = shared.folder.borrow().clone();
                    let answers = ask_chat_list(&connection, &folder).await;
                    take_chat_list(&qt, &shared, &generation, mine, &connection, &folder, answers);
                }
            };
            pressed::send(&leaving, turn, sending, said, || draw(&qt, &shared, &generation)).await;
        });
    }

    pub fn add_todo(self: Pin<&mut Self>, id: &QString, title: &QString) {
        let (id, title) = (id.to_string(), title.to_string());
        let folder = self.rust().shared.folder.borrow().clone();
        let done = format!("Added \u{201c}{title}\u{201d} to the to-do list.");
        self.list_action("Could not add it to the to-do list", Some(done), move |shared| async move {
            let chat = json!({ "threadId": id, "folder": folder, "title": title });
            ask(&shared, "A0.todos", "add", json!({ "title": title, "chat": chat }))
                .await
                .map(|_| ())
                .map_err(|e| e.to_string())
        });
    }

    pub fn open_file(self: Pin<&mut Self>, folder: &QString, path: &QString) {
        self.show_file(folder.to_string(), path.to_string(), false, false, false);
    }

    pub fn open_file_to_read(self: Pin<&mut Self>, folder: &QString, path: &QString) {
        self.show_file(folder.to_string(), path.to_string(), true, false, false);
    }

    pub fn reload_file(self: Pin<&mut Self>, all: bool) {
        let Ok(viewed) = serde_json::from_str::<Value>(&self.viewed_file().to_string()) else { return };
        let (Some(folder), Some(path)) = (viewed["folder"].as_str(), viewed["path"].as_str()) else { return };
        let (folder, path) = (folder.to_owned(), path.to_owned());
        self.show_file(folder, path, viewed["readOnly"] == true, all, true);
    }

    /// Reads a file for the viewer, only to look at when `read_only` (a message's file): `all` of a long text; `quiet`
    /// keeps what is shown until it is read, and when it could not be, which `filesActed` says ("reload").
    fn show_file(mut self: Pin<&mut Self>, folder: String, path: String, read_only: bool, all: bool, quiet: bool) {
        let opened = Arc::clone(&self.rust().file_generation);
        let mine = opened.fetch_add(1, Ordering::SeqCst) + 1;
        let name = path.rsplit('/').next().unwrap_or(&path).to_owned();
        let place = json!({ "folder": folder, "path": path, "name": name, "readOnly": read_only });
        let shown = |mut place: Value, fields: Value| {
            if let (Some(place), Value::Object(fields)) = (place.as_object_mut(), fields) {
                place.extend(fields);
            }
            QString::from(place.to_string().as_str())
        };
        let unread = |session: Pin<&mut qobject::Session>, folder: &str, path: &str, why: &str| {
            let text = |value: &str| QString::from(value);
            session.files_acted(text("reload"), text(folder), text(path), text(""), text(""), text(why));
        };
        if !quiet {
            self.as_mut().set_viewed_file(shown(place.clone(), json!({ "state": "reading" })));
            self.as_mut().leave_viewed();
            self.follow_wanted(|watch| watch.viewed = Some((folder.clone(), path.clone())));
        }
        let kept_at = files_place(&self.server().to_string(), &folder, &path);
        let Some(connection) = self.rust().shared.connection() else {
            if quiet {
                unread(self, &folder, &path, NO_LINK);
            } else {
                self.set_viewed_file(shown(place, json!({ "state": "failed", "error": NO_LINK })));
            }
            return;
        };
        let qt = self.qt_thread();
        runtime().spawn(async move {
            // A link to a file that is not there (a path from the wrong folder) names both, as the web's viewer does,
            // not the server's "reports is not there." for the first folder missing on the way.
            // The folder of a message's file says a person nothing.
            let missing = if read_only { format!("{name} is not in the chat's folder any more.") } else { format!("{path} is not in {folder}.") };
            let call = |method: &'static str, args: Value| {
                let connection = Arc::clone(&connection);
                let missing = missing.clone();
                async move {
                    connection.call(files::WORKSPACE_FILES, method, args).await.map_err(|error| match error {
                        CallError::App(error) if error.code == "not_found" && method != "readPages" => missing,
                        error => error.to_string(),
                    })
                }
            };
            let show = |(mut fields, preview): (Value, Option<Preview>)| {
                if read_only && fields["editable"] == true {
                    fields["editable"] = json!(false);
                }
                let (qt, opened, place) = (qt.clone(), Arc::clone(&opened), place.clone());
                let (folder, path) = (folder.clone(), path.clone());
                async move {
                    let named = path.clone();
                    show_viewed(&qt, &opened, mine, &named, &fields, quiet, move |mut session, fields, colours| {
                        if quiet && fields["state"] == "failed" {
                            unread(session, &folder, &path, fields["error"].as_str().unwrap_or_default());
                        } else {
                            session.as_mut().set_viewed_colours(QString::from(colours));
                            let parts = QString::from(preview.as_ref().map_or("", |preview| &preview.parts));
                            session.as_mut().rust_mut().preview = preview;
                            session.as_mut().set_viewed_parts(parts);
                            session.set_viewed_file(shown(place, fields));
                        }
                    })
                    .await;
                }
            };
            let failed = |why: String| (json!({ "state": "failed", "error": why }), None);
            if files::is_archive(&path) && connection.has_capability(files::HAS_ARCHIVES) {
                let archive = |fields: Value| {
                    let mut shown = json!({ "state": "shown", "viewer": "archive" });
                    shown.as_object_mut().unwrap().extend(fields.as_object().cloned().unwrap_or_default());
                    shown
                };
                if !quiet {
                    show((archive(json!({ "making": true })), None)).await;
                }
                let of = json!({ "folder": folder, "path": path });
                let read = async {
                    let stat = call("stat", of.clone()).await?;
                    let listed = call("archive", of).await?;
                    if listed["state"] != "listed" {
                        let why = "What is inside cannot be listed: this archive is damaged, or a part of it is missing.";
                        return Ok((archive(json!({ "hash": stat["hash"], "size": stat["size"], "why": why })), None));
                    }
                    let reader = Arc::<Reader>::default();
                    let preview = Preview { parts: reader.archive(&listed).await?, reader, path: path.clone(), text: "".into() };
                    Ok((archive(json!({ "hash": stat["hash"], "size": stat["size"] })), Some(preview)))
                };
                match read.await {
                    Ok(answer) => show(answer).await,
                    Err(why) if why == missing || quiet => show(failed(why)).await,
                    Err(why) => show((archive(json!({ "why": format!("Could not list it: {why}") })), None)).await,
                }
                return;
            }
            if makes_pages(&connection, &path) {
                let cache = files::cache_dir();
                let as_shown = |mut fields: Value| {
                    fields["state"] = json!("shown");
                    (fields, None)
                };
                // Those it had last show at once; then the server says whether the file still has them.
                let last = if quiet { None } else { PAGES.lock().unwrap().get(&kept_at).cloned() };
                let here = last.and_then(|last| files::pages_here(&path, &last, cache.as_deref()?));
                if !quiet {
                    show(as_shown(here.clone().unwrap_or_else(|| files::making_pages(&path)))).await;
                }
                match files::pages(&folder, &path, cache.as_deref(), &call).await {
                    Ok(made) => {
                        if let Some(id) = made["pages"].as_str() {
                            PAGES.lock().unwrap().insert(kept_at, id.to_owned());
                        }
                        if here.as_ref() != Some(&made) {
                            show(as_shown(made)).await;
                        }
                    }
                    Err(why) if why == missing || quiet => show(failed(why)).await,
                    // What it had stays: the line went before the server could say whether it still has that.
                    Err(_) if here.is_some() => {}
                    Err(why) => show(as_shown(json!({ "viewer": "pages", "why": format!("Could not show its pages: {why}") }))).await,
                }
                return;
            }
            // One that is here already shows at once; then the server says whether it is still what the folder holds.
            let kept = if quiet || all { None } else { FILES.lock().unwrap().get(&kept_at) };
            if let Some(kept) = kept {
                show(viewed_fields(&folder, &path, all, &kept, &call).await).await;
                match call("stat", json!({ "folder": folder, "path": path })).await {
                    Ok(stat) if !kept.is_of(&stat) => {
                        // As a change on disk while it shows: read again, but for edits made in it meanwhile.
                        let hash = stat["hash"].as_str().unwrap_or_default().to_owned();
                        let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                            if opened.load(Ordering::SeqCst) == mine {
                                session.file_statted(QString::from(folder.as_str()), QString::from(path.as_str()), QString::from(hash.as_str()), false);
                            }
                        });
                    }
                    Err(why) if why == missing => {
                        FILES.lock().unwrap().forget(&kept_at);
                        show(failed(why)).await;
                    }
                    _ => {}
                }
                return;
            }
            let at_once = connection.has_capability("host.file-open");
            let fields = match files::open(&folder, &path, files::CHUNK_BYTES, at_once, &call).await {
                Ok(file) => {
                    let file = Arc::new(file);
                    FILES.lock().unwrap().keep(&kept_at, &file);
                    viewed_fields(&folder, &path, all, &file, &call).await
                }
                Err(why) => failed(why),
            };
            show(fields).await;
        });
    }

    pub fn show_picture(self: Pin<&mut Self>, folder: &QString, path: &QString) -> QString {
        let (server, folder, path) = (self.server().to_string(), folder.to_string(), path.to_string());
        if let Some(connection) = self.rust().shared.connection() {
            let (qt, server, folder, path) = (self.qt_thread(), server.clone(), folder.clone(), path.clone());
            runtime().spawn(async move {
                let Some(came) = picture_now(&connection, &server, &folder, &path).await else { return };
                let picture = came.unwrap_or_else(|why| json!({ "why": why })).to_string();
                let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                    let text = |value: &str| QString::from(value);
                    session.text_picture(text(&folder), text(&path), text(&picture));
                });
            });
        }
        let Some(pictures) = PICTURES.as_ref() else { return QString::default() };
        let pictures = pictures.lock().unwrap();
        let kept = pictures.kept(&files_place(&server, &folder, &path)).map(|kept| pictures.shown(&kept).to_string());
        QString::from(kept.unwrap_or_default().as_str())
    }

    pub fn files_ahead(self: Pin<&mut Self>, folder: &QString, paths: &QString, wanted: bool) {
        let Ok(paths) = serde_json::from_str::<Vec<String>>(&paths.to_string()) else { return };
        let (server, folder) = (self.server().to_string(), folder.to_string());
        let shared = Arc::clone(&self.rust().shared);
        {
            let mut ahead = shared.ahead.lock().unwrap();
            for path in paths {
                let place = files_place(&server, &folder, &path);
                ahead.wanted.retain(|(kept, ..)| *kept != place);
                if wanted && !ahead.passed.contains(&place) {
                    ahead.wanted.push((place, folder.clone(), path));
                }
            }
            // The ones shown last go first.
            let over = ahead.wanted.len().saturating_sub(MOST_AHEAD);
            ahead.wanted.drain(..over);
            if ahead.wanted.is_empty() || std::mem::replace(&mut ahead.loading, true) {
                return;
            }
        }
        runtime().spawn(load_ahead(shared));
    }

    /// What was made of the file on the screen goes with it.
    fn leave_viewed(mut self: Pin<&mut Self>) {
        self.as_mut().set_viewed_colours(QString::default());
        self.as_mut().set_viewed_parts(QString::default());
        self.rust_mut().preview = None;
    }

    pub fn viewed_text(&self) -> QString {
        self.rust().preview.as_ref().map_or_else(QString::default, |preview| QString::from(&*preview.text))
    }

    pub fn preview_again(self: Pin<&mut Self>, text: &QString) {
        let Some(preview) = &self.rust().preview else { return };
        let (reader, path) = (Arc::clone(&preview.reader), preview.path.clone());
        let text: Arc<str> = text.to_string().into();
        let opened = Arc::clone(&self.rust().file_generation);
        let mine = opened.load(Ordering::SeqCst);
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let preview = Preview::of(reader, &path, text, false).await;
            let _ = qt.on_window(move |mut session: Pin<&mut qobject::Session>| {
                if opened.load(Ordering::SeqCst) == mine {
                    let parts = QString::from(preview.parts.as_str());
                    session.as_mut().rust_mut().preview = Some(preview);
                    session.set_viewed_parts(parts);
                }
            });
        });
    }

    pub fn order_table(self: Pin<&mut Self>, column: i32, down: bool) {
        let Some(preview) = &self.rust().preview else { return };
        let reader = Arc::clone(&preview.reader);
        let opened = Arc::clone(&self.rust().file_generation);
        let mine = opened.load(Ordering::SeqCst);
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let rows = reader.order(column, down).await.unwrap_or_default();
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                if opened.load(Ordering::SeqCst) == mine {
                    session.table_ordered(column, down, QString::from(rows.as_str()));
                }
            });
        });
    }

    pub fn close_file(mut self: Pin<&mut Self>) {
        self.rust().file_generation.fetch_add(1, Ordering::SeqCst);
        self.follow_wanted(|watch| watch.viewed = None);
        self.as_mut().set_viewed_file(QString::default());
        self.leave_viewed();
    }

    pub fn open_file_with_system(self: Pin<&mut Self>) {
        let Ok(mut viewed) = serde_json::from_str::<Value>(&self.viewed_file().to_string()) else { return };
        let (Some(folder), Some(path)) =
            (viewed["folder"].as_str().map(str::to_owned), viewed["path"].as_str().map(str::to_owned))
        else {
            return;
        };
        let opened = Arc::clone(&self.rust().file_generation);
        let mine = opened.load(Ordering::SeqCst);
        let (Some(connection), Some(cache)) = (self.rust().shared.connection(), files::cache_dir()) else { return };
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let at_once = connection.has_capability("host.file-open");
            let saved = files::save(&folder, &path, &cache, at_once, |method, args| {
                let connection = Arc::clone(&connection);
                async move { connection.call(files::WORKSPACE_FILES, method, args).await.map_err(|e| e.to_string()) }
            })
            .await;
            let _ = qt.on_window(move |mut session: Pin<&mut qobject::Session>| {
                if opened.load(Ordering::SeqCst) != mine {
                    return;
                }
                match saved {
                    Ok(url) => session.open_externally(QString::from(url.as_str())),
                    Err(why) => {
                        viewed["saveProblem"] = json!(format!("Could not open it with the system's app: {why}."));
                        session.as_mut().set_viewed_file(QString::from(viewed.to_string().as_str()));
                    }
                }
            });
        });
    }

    pub fn pause_chat(self: Pin<&mut Self>) {
        self.chat_request("pause", "Not paused");
    }

    pub fn resume_chat(self: Pin<&mut Self>) {
        self.chat_request("resume", "Not resumed");
    }

    /// One of omp's requests about the chat itself (`pause`, `resume`); a failure is said as the web's box says it.
    fn chat_request(self: Pin<&mut Self>, method: &'static str, could_not: &'static str) {
        let failed = move |why: String| ChatChange::Problem(format!("{could_not}: {why}"));
        self.act_in_chat(failed, move |connection, thread_id| async move {
            let asked = json!({ "threadId": thread_id, "method": method, "params": {} });
            let done = connection.call("A0.chatSession", "request", asked).await;
            done.err().map(|error| failed(error.to_string())).into_iter().collect()
        });
    }

    pub fn cancel_continue(self: Pin<&mut Self>) {
        let failed = |why: String| ChatChange::Problem(format!("It will still continue: {why}"));
        self.act_in_chat(failed, move |connection, thread_id| async move {
            let done = connection.call("A0.chatSession", "cancelContinue", json!({ "threadId": thread_id })).await;
            done.err().map(|error| failed(error.to_string())).into_iter().collect()
        });
    }

    pub fn dismiss_notice(self: Pin<&mut Self>, id: i64) {
        if let Some(chat) = self.rust().shared.chat.lock().unwrap().as_ref() {
            let _ = chat.commands.send(Command::DismissNotice(id));
        }
    }

    pub fn clear_sign_in(self: Pin<&mut Self>) {
        if let Some(chat) = self.rust().shared.chat.lock().unwrap().as_ref() {
            let _ = chat.commands.send(Command::ClearSignIn);
        }
    }

    pub fn signed_in(self: Pin<&mut Self>, name: &QString) {
        if let Some(chat) = self.rust().shared.chat.lock().unwrap().as_ref() {
            let _ = chat.commands.send(Command::SignedIn(name.to_string()));
        }
    }
    /// Clears the plan review, its loaded text and extension widgets when the chat changes.
    fn clear_inchat(mut self: Pin<&mut Self>) {
        self.as_mut().set_proposal(QString::default());
        self.as_mut().set_plan_content(QString::default());
        self.as_mut().set_plan_problem(QString::default());
        self.as_mut().set_widgets(QString::from("[]"));
    }

    // In-chat plan review and role cycling.
    pub fn read_plan(self: Pin<&mut Self>, path: &QString) {
        let path = path.to_string();
        let shared = Arc::clone(&self.rust().shared);
        let failed = |why: String| ChatChange::PlanProblem(format!("Could not read the plan: {why}"));
        self.act_in_chat(failed, move |_, thread_id| async move {
            // Over the next link when this one goes before the answer.
            let asked = json!({ "threadId": thread_id, "method": "get_plan", "params": { "planFilePath": path } });
            match ask(&shared, "A0.chatSession", "request", asked).await {
                Ok(plan) => vec![
                    ChatChange::PlanContent(plan["content"].as_str().unwrap_or_default().to_owned()),
                    ChatChange::PlanProblem(String::new()),
                ],
                Err(error) => vec![failed(error.to_string())],
            }
        });
    }

    pub fn approve_plan(mut self: Pin<&mut Self>, path: &QString, title: &QString) {
        self.as_mut().set_plan_problem(QString::default());
        let (path, title) = (path.to_string(), title.to_string());
        let failed = |why: String| ChatChange::PlanProblem(format!("Could not approve it: {why}"));
        self.act_in_chat(failed, move |connection, thread_id| async move {
            match models::request(&connection, &thread_id, "approve_plan", json!({ "planFilePath": path, "title": title })).await {
                Ok(_) => vec![
                    ChatChange::Proposal(String::new()),
                    ChatChange::PlanContent(String::new()),
                    plan_change(models::plan_mode(&connection, &thread_id).await.ok()),
                ],
                Err(error) => vec![failed(error.to_string())],
            }
        });
    }

    pub fn clear_proposal(mut self: Pin<&mut Self>) {
        let plan: Value = serde_json::from_str(&self.proposal().to_string()).unwrap_or_default();
        if let Some(call) = plan["call"].as_str() {
            SET_ASIDE.lock().unwrap().insert(call.to_owned());
        }
        self.as_mut().set_proposal(QString::default());
        self.as_mut().set_plan_content(QString::default());
        self.as_mut().set_plan_problem(QString::default());
    }

    pub fn cycle_role(self: Pin<&mut Self>, direction: &QString) {
        let direction = direction.to_string();
        if !matches!(direction.as_str(), "forward" | "backward") { return; }
        let failed = |why: String| ChatChange::Problem(format!("Could not switch the model: {why}"));
        self.act_in_chat(failed, move |connection, thread_id| async move {
            match models::request(&connection, &thread_id, "cycle_role_models", json!({ "direction": direction })).await {
                Ok(switched) if switched.is_null() => vec![ChatChange::Problem("Only one role model available".into())],
                Ok(_) => {
                    let (state, roles) = tokio::join!(
                        models::chat_state(&connection, &thread_id),
                        models::role_models(&connection, &thread_id),
                    );
                    let mut changes = vec![roles_change(roles.ok().flatten())];
                    if let Ok(state) = state { changes.push(model_change(&state)); }
                    changes
                }
                Err(error) => vec![failed(error.to_string())],
            }
        });
    }

    pub fn host_request(mut self: Pin<&mut Self>, tag: &QString, method: &QString, params: &QString) {
        let tag = tag.to_string();
        let shared = Arc::clone(&self.rust().shared);
        let Some(thread_id) = shared.chat_id() else {
            let words = QString::from("Open a chat first: omp answers this inside a chat.");
            self.as_mut().host_answered(QString::from(tag.as_str()), true, words);
            return;
        };
        let params: Value = serde_json::from_str(&params.to_string()).unwrap_or(json!({}));
        let method = method.to_string();
        // The page of the sign-in before, given up, stood there until the new one came, and could be pressed.
        if matches!(method.as_str(), "login" | "mcp_reauth") {
            self.as_mut().clear_sign_in();
        }
        let asked = json!({ "threadId": thread_id, "method": method, "params": params });
        let server = self.server().to_string();
        // What it said last shows at once, also without a link; the new answer takes its place.
        if let Some(last) = last_answer(&server, "A0.chatSession", "request", &asked) {
            let last = last.to_string();
            self.as_mut().host_answered(QString::from(tag.as_str()), false, QString::from(last.as_str()));
        }
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let (failed, answer) = match ask_keeping(&shared, &server, "A0.chatSession", "request", asked).await {
                Ok(answer) => (false, answer.to_string()),
                Err(error) => (true, error.to_string()),
            };
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                session.host_answered(QString::from(tag.as_str()), failed, QString::from(answer.as_str()))
            });
        });
    }

    pub fn dismiss_toast(self: Pin<&mut Self>, id: i64) {
        if let Some(chat) = self.rust().shared.chat.lock().unwrap().as_ref() {
            let _ = chat.commands.send(Command::DismissToast(id));
        }
    }

    /// The side panels' details, the goal's problem and the jobs of the chat that was open go with it.
    fn clear_details(mut self: Pin<&mut Self>) {
        self.as_mut().set_chat_details(QString::default());
        self.as_mut().set_goal_problem(QString::default());
        self.as_mut().set_chat_jobs(QString::default());
        self.as_mut().set_job_detail(QString::default());
    }

    pub fn goal_op(self: Pin<&mut Self>, op: &QString) {
        let op = op.to_string();
        if matches!(op.as_str(), "pause" | "resume" | "drop") {
            self.tell_chat(Command::Goal { op, objective: None, budget: None });
        }
    }

    pub fn create_goal(self: Pin<&mut Self>, objective: &QString, budget: i64) {
        let objective = objective.to_string().trim().to_owned();
        if objective.is_empty() {
            return;
        }
        let budget = (budget > 0).then_some(budget);
        self.tell_chat(Command::Goal { op: "create".into(), objective: Some(objective), budget });
    }

    fn tell_chat(self: Pin<&mut Self>, command: Command) {
        self.tell_or(command, |_, _| {});
    }

    /// Asks something of the open chat's task. One that ended with the link leaves its chat to the next link's: `command`
    /// goes there, and `failed` says why when none comes (`link_for`). An Edit and a `/btw` pressed while the link was away
    /// went nowhere and blocked every later one (Dec 23).
    fn tell_or(self: Pin<&mut Self>, command: Command, failed: impl FnOnce(Pin<&mut qobject::Session>, &str) + Send + 'static) {
        let shared = Arc::clone(&self.rust().shared);
        let told = shared.chat.lock().unwrap().as_ref().map(|chat| (chat.thread_id.clone(), chat.commands.send(command)));
        let Some((thread_id, Err(tokio::sync::mpsc::error::SendError(command)))) = told else { return };
        let qt = self.qt_thread();
        runtime().spawn(async move {
            match link_for(&shared, &thread_id, ACT_WITHIN).await {
                Ok(_) => tell_chat(&shared, &thread_id, command),
                Err(why) => {
                    let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                        if session.chat_id().to_string() == thread_id {
                            failed(session, &why);
                        }
                    });
                }
            }
        });
    }

    pub fn read_btw(mut self: Pin<&mut Self>) {
        // Until the server answers, as the panel showed them last: at a start it opens before the chat has its line.
        let view: Value = serde_json::from_str(&self.side_questions().to_string()).unwrap_or_default();
        let last = self.rust().shared.chat_id().and_then(|id| self.last_shown().value(&format!("btw {id}")));
        if let (true, Some(records)) = (view["records"].is_null(), last) {
            let mut btw = omp_core::btw::Btw::new(now);
            btw.set_records(records.as_array().map_or(&[][..], Vec::as_slice));
            self.as_mut().set_side_questions(QString::from(btw_view(&btw, &None).as_str()));
        }
        self.tell_chat(Command::BtwRead);
    }

    pub fn ask_btw(self: Pin<&mut Self>, question: &QString, record_id: &QString) {
        let question = question.to_string().trim().to_owned();
        let record_id = record_id.to_string();
        let from_box = record_id.is_empty();
        if question.is_empty() {
            return;
        }
        let open = self.rust().shared.chat.lock().unwrap().is_some();
        if !open {
            self.btw_asked(from_box, QString::from("Open a chat first."));
            return;
        }
        let asked = Command::BtwAsk { question, record_id: (!from_box).then_some(record_id) };
        self.tell_or(asked, move |session, why| session.btw_asked(from_box, QString::from(why)));
    }

    pub fn cancel_btw(self: Pin<&mut Self>, record_id: &QString) {
        self.tell_chat(Command::BtwCancel(record_id.to_string()));
    }

    pub fn select_btw(self: Pin<&mut Self>, record_id: &QString) {
        self.tell_chat(Command::BtwSelect(record_id.to_string()));
    }

    pub fn set_btw_shown(self: Pin<&mut Self>, shown: bool) {
        self.tell_chat(Command::BtwShown(shown));
    }

    /// Runs `work` with the server's connection on the runtime; nothing without one.
    fn with_connection<F, Fut>(self: Pin<&mut Self>, work: F)
    where
        F: FnOnce(Arc<Connection>, Qt) -> Fut + Send + 'static,
        Fut: std::future::Future<Output = ()> + Send + 'static,
    {
        let Some(connection) = self.rust().shared.connection.lock().unwrap().clone() else { return };
        let qt = self.qt_thread();
        runtime().spawn(work(connection, qt));
    }

    pub fn read_shares(mut self: Pin<&mut Self>) {
        let last = self.last_shown();
        if self.shares().is_empty() {
            if let Some(shown) = last.get("shares") {
                self.as_mut().set_shares(shown);
            }
        }
        let (qt, shared) = (self.qt_thread(), Arc::clone(&self.rust().shared));
        runtime().spawn(async move {
            let list = shares_shown(ask(&shared, SHARES, "list", json!({})).await);
            last.keep("shares", &list);
            let list = list.to_string();
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.set_shares(QString::from(list.as_str())));
        });
    }

    pub fn set_shares_shown(self: Pin<&mut Self>, shown: bool) {
        self.rust().shared.shares_shown.store(shown, Ordering::SeqCst);
    }

    pub fn share_page(self: Pin<&mut Self>, folder: &QString, path: &QString) {
        let asked = json!({ "folder": folder.to_string(), "path": path.to_string() });
        self.with_connection(move |connection, qt| share_act(connection, qt, "sharePage", asked, "Shared as a page.".into()));
    }

    pub fn make_share_link(self: Pin<&mut Self>, id: &QString) {
        let (id, shared) = (id.to_string(), Arc::clone(&self.rust().shared));
        self.with_connection(move |connection, qt| async move {
            let (url, ended) = match connection.call(SHARES, "open", json!({ "id": id })).await {
                Ok(opened) => (opened["url"].as_str().unwrap_or_default().to_owned(), false),
                // The share ended (stopped, or its service did): there is nothing to link to any more.
                Err(CallError::App(error)) if error.code == "not_found" => (String::new(), true),
                Err(_) => (String::new(), false),
            };
            if ended {
                keep_services(&shared, |each| each != id);
            }
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                session.share_link_made(QString::from(id.as_str()), QString::from(url.as_str()), ended);
            });
        });
    }

    /// Lists a directory as `filesListed`: as it was listed last at once, then as the server lists it now.
    pub fn list_files(self: Pin<&mut Self>, folder: &QString, path: &QString, show_ignored: bool, matching: &QString) {
        let (folder, path, matching) = (folder.to_string(), path.to_string(), matching.to_string());
        let (qt, shared, server) = (self.qt_thread(), Arc::clone(&self.rust().shared), self.server().to_string());
        let mut asked = json!({ "folder": folder, "showIgnored": show_ignored });
        if !path.is_empty() {
            asked["path"] = json!(path);
        }
        if !matching.is_empty() {
            asked["match"] = json!(matching);
        }
        let show = move |result: String, code: String, message: String| {
            let (folder, path, matching) = (folder.clone(), path.clone(), matching.clone());
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                let text = |value: &str| QString::from(value);
                session.files_listed(text(&folder), text(&path), text(&matching), text(&result), text(&code), text(&message));
            });
        };
        if let Some(last) = last_answer(&server, files::WORKSPACE_FILES, "list", &asked) {
            show(last.to_string(), String::new(), String::new());
        }
        runtime().spawn(async move {
            match ask_keeping(&shared, &server, files::WORKSPACE_FILES, "list", asked).await {
                Ok(result) => show(result.to_string(), String::new(), String::new()),
                Err(CallError::App(error)) => show(String::new(), error.code, error.message),
                Err(other) => show(String::new(), String::new(), other.to_string()),
            }
        });
    }

    pub fn read_git(self: Pin<&mut Self>, folder: &QString) {
        let folder = folder.to_string();
        let (qt, shared, server) = (self.qt_thread(), Arc::clone(&self.rust().shared), self.server().to_string());
        let asked = json!({ "folder": folder });
        let show = move |state: String| {
            let folder = folder.clone();
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                session.git_read(QString::from(folder.as_str()), QString::from(state.as_str()));
            });
        };
        if let Some(last) = last_answer(&server, "A1.gitState", "read", &asked) {
            show(last.to_string());
        }
        runtime().spawn(async move {
            let state = ask_keeping(&shared, &server, "A1.gitState", "read", asked).await;
            show(state.map(|state| state.to_string()).unwrap_or_default());
        });
    }

    pub fn watch_files(self: Pin<&mut Self>, folder: &QString, paths: &QString) {
        let folder = folder.to_string();
        let paths: Vec<String> = serde_json::from_str(&paths.to_string()).unwrap_or_default();
        self.follow_wanted(|watch| {
            watch.folder = folder;
            watch.paths = paths;
        });
    }

    pub fn follow_files(self: Pin<&mut Self>, folder: &QString) {
        let folder = folder.to_string();
        self.follow_wanted(|watch| {
            if watch.folder != folder {
                watch.folder = folder;
                watch.paths.clear();
            }
        });
    }

    pub fn follow_files_again(self: Pin<&mut Self>) {
        self.follow_wanted(|_| {});
    }

    /// Changes what of the disk is to be followed, and has the server follow that: over a new link all of it anew.
    fn follow_wanted(&self, change: impl FnOnce(&mut FilesWatch)) {
        let shared = &self.rust().shared;
        let connection = shared.connection();
        let mut watch = shared.files_watch.lock().unwrap();
        change(&mut watch);
        let wanted = watch.wanted();
        let tell = |connection: &Arc<Connection>, folder: &str, paths: &[String]| {
            let (connection, asked) = (Arc::clone(connection), json!({ "folder": folder, "paths": paths }));
            runtime().spawn(async move {
                // A failed watch is asked again with the next change; nothing to show for it.
                let _ = connection.call(files::WORKSPACE_FILES, "watch", asked).await;
            });
        };
        if let Some(kept) = watch.following.as_mut() {
            let here = connection.as_ref().is_some_and(|now| Arc::ptr_eq(now, &kept.connection));
            match &wanted {
                Some((folder, paths)) if here && *folder == kept.folder => {
                    if *paths != kept.paths {
                        tell(&kept.connection, folder, paths);
                        kept.paths.clone_from(paths);
                    }
                    return;
                }
                None if here => tell(&kept.connection, &kept.folder, &[]),
                _ => {}
            }
            kept.task.abort();
            kept.connection.unsubscribe(&kept.stream);
            watch.following = None;
        }
        let (Some(connection), Some((folder, paths))) = (connection, wanted) else { return };
        let stream = format!("{}/changed/{folder}", files::WORKSPACE_FILES);
        let Ok(mut events) = connection.subscribe(&stream, None) else { return };
        let qt = self.qt_thread();
        let task = runtime().spawn(async move {
            while let Some(event) = events.recv().await {
                let field = |name: &str| QString::from(event.payload[name].as_str().unwrap_or_default());
                let (folder, path, change) = (field("folder"), field("path"), field("change"));
                let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.file_changed(folder, path, change));
            }
        });
        if !paths.is_empty() {
            tell(&connection, &folder, &paths);
        }
        watch.following = Some(FilesFollow { folder, stream, task: task.abort_handle(), connection, paths });
    }

    pub fn omp_settings(&self) -> QString {
        QString::from(include_str!("../data/omp-settings.json"))
    }

    pub fn follow_config(mut self: Pin<&mut Self>, folder: &QString) {
        let folder = (!folder.is_empty()).then(|| folder.to_string());
        let shared = Arc::clone(&self.rust().shared);
        shared.stop_following_config();
        let view = Arc::new(Mutex::new(ConfigView::new(folder.clone())));
        let server = self.server().to_string();
        // As they were last, until they are read: before, the page said that it reads them, or that there is no server.
        if let Some(last) = last_answer(&server, config::CONFIG_STORE, "list", &json!({ "folder": folder })) {
            view.lock().unwrap().listed(&last);
            let shown = view.lock().unwrap().json().to_string();
            self.as_mut().set_config(QString::from(shown.as_str()));
        }
        let stream = config::changes_stream(folder.as_deref());
        let qt = self.qt_thread();
        let (followed, changes, task_shared) = (Arc::clone(&view), stream.clone(), Arc::clone(&shared));
        let task = runtime().spawn(async move {
            let started = std::time::Instant::now();
            let mut lost: Option<Arc<Connection>> = None;
            // Over each link the app makes while the page is open.
            while let Some(connection) = next_link(&task_shared, &server, lost.as_ref(), started).await {
                if let Ok(mut events) = connection.subscribe(&changes, None) {
                    read_config(&qt, &followed, &task_shared, &server).await;
                    while let Some(event) = events.recv().await {
                        followed.lock().unwrap().changed(&event.payload);
                        show_config(&qt, &followed);
                        keep_config(&followed, &server);
                    }
                }
                lost = Some(connection);
            }
        });
        *shared.config_follow.lock().unwrap() = Some(ConfigFollow { view, stream, task: task.abort_handle() });
    }

    pub fn stop_config(mut self: Pin<&mut Self>) {
        self.rust().shared.stop_following_config();
        self.as_mut().set_config(QString::default());
    }

    pub fn write_config(self: Pin<&mut Self>, key: &QString, write: &QString) {
        let key = key.to_string();
        let Some(write) = ConfigWrite::from_page(&write.to_string()) else { return };
        let shared = Arc::clone(&self.rust().shared);
        let followed = shared.config_follow.lock().unwrap().as_ref().map(|kept| Arc::clone(&kept.view));
        let Some(view) = followed else { return };
        let (qt, server) = (self.qt_thread(), self.server().to_string());
        runtime().spawn(async move {
            let args = write.args(&key, &view.lock().unwrap());
            let mut result = ask(&shared, config::CONFIG_STORE, write.method(), args).await;
            if matches!(&result, Err(CallError::App(error)) if config::is_conflict(&error.code)) {
                // Another write or a hand edit changed the file first (or this one did, and the link lost its answer):
                // this one applies to the file as it is now.
                read_config(&qt, &view, &shared, &server).await;
                let args = write.args(&key, &view.lock().unwrap());
                result = ask(&shared, config::CONFIG_STORE, write.method(), args).await;
            }
            let said = match result {
                Ok(written) => {
                    view.lock().unwrap().changed(&written);
                    show_config(&qt, &view);
                    keep_config(&view, &server);
                    json!({ "key": key, "text": "", "failed": false })
                }
                Err(error) => json!({ "key": key, "text": format!("Could not save it: {error}"), "failed": true }),
            }
            .to_string();
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.set_config_said(QString::from(said.as_str())));
        });
    }

    pub fn kept_answers(&self) -> QString {
        let kept = omp_core::kept::state_file(omp_core::kept::ANSWERS).map(|path| omp_core::kept::read(&path));
        QString::from(kept.filter(Value::is_array).unwrap_or_else(|| json!([])).to_string().as_str())
    }

    pub fn keep_answers(&self, answers: &QString) {
        if let Some(path) = omp_core::kept::state_file(omp_core::kept::ANSWERS) {
            omp_core::kept::write_text(&path, answers.to_string());
        }
    }

    pub fn kept_expanded(&self, folder: &QString) -> QString {
        let kept = omp_core::kept::state_file(omp_core::kept::FILES)
            .map(|path| omp_core::kept::expanded(&path, &folder.to_string()))
            .unwrap_or_default();
        QString::from(json!(kept).to_string().as_str())
    }

    pub fn keep_expanded(&self, folder: &QString, directories: &QString) {
        let directories: Vec<String> = serde_json::from_str(&directories.to_string()).unwrap_or_default();
        if let Some(path) = omp_core::kept::state_file(omp_core::kept::FILES) {
            omp_core::kept::keep_expanded(&path, &folder.to_string(), &directories);
        }
    }

    pub fn kept_preview_height(&self) -> i32 {
        omp_core::kept::state_file(omp_core::kept::FILES)
            .and_then(|path| omp_core::kept::preview_height(&path))
            .and_then(|height| i32::try_from(height).ok())
            .unwrap_or(0)
    }

    pub fn keep_preview_height(&self, height: i32) {
        if let Some(path) = omp_core::kept::state_file(omp_core::kept::FILES) {
            omp_core::kept::keep_preview_height(&path, i64::from(height));
        }
    }

    pub fn kept_as_source(&self, folder: &QString, path: &QString) -> bool {
        omp_core::kept::state_file(omp_core::kept::FILES)
            .is_some_and(|kept| omp_core::kept::as_source(&kept, &folder.to_string(), &path.to_string()))
    }

    pub fn keep_as_source(&self, folder: &QString, path: &QString, source: bool) {
        if let Some(kept) = omp_core::kept::state_file(omp_core::kept::FILES) {
            omp_core::kept::keep_as_source(&kept, &folder.to_string(), &path.to_string(), source);
        }
    }

    pub fn kept_zoom(&self) -> f64 {
        omp_core::kept::state_file(omp_core::kept::WINDOW).and_then(|path| omp_core::kept::zoom(&path)).unwrap_or(0.0)
    }

    pub fn keep_zoom(&self, level: f64) {
        if let Some(path) = omp_core::kept::state_file(omp_core::kept::WINDOW) {
            omp_core::kept::keep_zoom(&path, level);
        }
    }

    pub fn note_wait(&self, name: &QString, ms: f64, screen: &QString) {
        told_wait(&name.to_string(), ms.max(0.0).round() as u64, &screen.to_string());
    }

    pub fn note_jump(&self, name: &QString, px: f64, screen: &QString) {
        crate::applog::ffi::note_jump(&name.to_string(), px, &screen.to_string());
    }

    pub fn note_activity(&self, kind: &QString) {
        crate::applog::ffi::note_activity(&kind.to_string());
    }

    pub fn kept_width(&self, column: &QString) -> f64 {
        omp_core::kept::state_file(omp_core::kept::WINDOW)
            .and_then(|path| omp_core::kept::width(&path, &column.to_string()))
            .unwrap_or(0.0)
    }

    pub fn keep_width(&self, column: &QString, px: f64) {
        if let Some(path) = omp_core::kept::state_file(omp_core::kept::WINDOW) {
            omp_core::kept::keep_width(&path, &column.to_string(), (px > 0.0).then_some(px));
        }
    }
    /// Tours completed on this computer, kept alongside other local app state.
    pub fn tour_done(&self, id: &QString) -> bool {
        omp_core::kept::state_file(omp_core::kept::TOURS)
            .is_some_and(|path| omp_core::kept::tour_done(&path, &id.to_string()))
    }

    pub fn take_mark(self: Pin<&mut Self>) {
        let (server, mark) = (self.server().to_string(), self.other_mark().to_string());
        if let Some(path) = omp_core::kept::state_file(omp_core::kept::WORDS_MARKS) {
            omp_core::kept::keep_mark(&path, &server, &mark);
        }
        self.set_other_mark(QString::default());
    }

    pub fn keep_tour_done(&self, id: &QString) {
        if let Some(path) = omp_core::kept::state_file(omp_core::kept::TOURS) {
            omp_core::kept::keep_tour_done(&path, &id.to_string());
        }
    }
    pub fn tour_offered(&self, id: &QString) -> bool {
        omp_core::kept::state_file(omp_core::kept::TOURS)
            .is_some_and(|path| omp_core::kept::tour_offered(&path, &id.to_string()))
    }

    pub fn keep_tour_offered(&self, id: &QString) {
        if let Some(path) = omp_core::kept::state_file(omp_core::kept::TOURS) {
            omp_core::kept::keep_tour_offered(&path, &id.to_string());
        }
    }
    pub fn sign_ins_put_off(&self) -> QString {
        let kept = omp_core::kept::state_file(omp_core::kept::SIGN_INS);
        kept.map_or_else(QString::default, |path| QString::from(omp_core::kept::sign_ins_put_off(&path).to_string()))
    }

    pub fn keep_sign_ins_put_off(&self, value: &QString) {
        let Ok(value) = serde_json::from_str(&value.to_string()) else { return };
        if let Some(path) = omp_core::kept::state_file(omp_core::kept::SIGN_INS) {
            omp_core::kept::keep_sign_ins_put_off(&path, &value);
        }
    }

    pub fn setup_record(&self) -> QString {
        omp_core::kept::state_file(omp_core::kept::SETUP)
            .and_then(|path| omp_core::kept::setup_record(&path))
            .map_or_else(QString::default, |record| QString::from(record.to_string()))
    }

    pub fn keep_setup_record(&self, value: &QString) {
        let Ok(record) = serde_json::from_str(&value.to_string()) else { return };
        if let Some(path) = omp_core::kept::state_file(omp_core::kept::SETUP) {
            omp_core::kept::keep_setup_record(&path, &record);
        }
    }

    pub fn clear_setup_record(&self) {
        if let Some(path) = omp_core::kept::state_file(omp_core::kept::SETUP) {
            omp_core::kept::clear_setup_record(&path);
        }
    }

    /// Voice input bridge for QtMultimedia's WAV output (`omp_core::voice`); the server receives the WAV as base64.
    pub fn voice_file_url(&self) -> QString {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_nanos());
        let Some(dir) = voice::dir() else { return QString::default() };
        let _ = std::fs::create_dir_all(&dir);
        QString::from(format!("file://{}", voice::part(&dir, nonce).to_string_lossy()))
    }

    pub fn voice_file_base64(&self, path: &QString) -> QString {
        let Some(mut bytes) = voice_part(path).and_then(|path| std::fs::read(path).ok()) else { return QString::default() };
        voice::mend_wav(&mut bytes);
        QString::from(BASE64.encode(bytes))
    }

    pub fn remove_voice_file(&self, path: &QString) {
        if let Some(path) = voice_part(path) {
            let _ = std::fs::remove_file(path);
        }
    }

    pub fn write_voice_file_base64(&self, path: &QString, data: &QString, append: bool) -> bool {
        let Some(path) = voice_part(path) else { return false };
        let Ok(bytes) = BASE64.decode(data.to_string().as_bytes()) else { return false };
        if append {
            let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) else { return false };
            std::io::Write::write_all(&mut file, &bytes).is_ok()
        } else {
            std::fs::write(path, bytes).is_ok()
        }
    }

    pub fn keep_voice(&self, unsent: &QString) {
        if let Some(dir) = voice::dir() {
            let unsent = serde_json::from_str(&unsent.to_string()).unwrap_or(Value::Null);
            voice::keep(&voice::unsent_file(&dir, one_name(&self.server().to_string())), &unsent);
        }
    }

    pub fn kept_voice(&self) -> QString {
        let kept = voice::dir().map(|dir| kept::read(&voice::unsent_file(&dir, one_name(&self.server().to_string()))));
        kept.filter(|kept| !kept.is_null()).map(|kept| QString::from(kept.to_string().as_str())).unwrap_or_default()
    }

    pub fn copy_text(&self, text: &QString) {
        let text = text.to_string();
        crate::clipboard::ffi::clipboard_set_text(text.as_str());
    }


    pub fn port_call(self: Pin<&mut Self>, tag: &QString, port: &QString, method: &QString, args: &QString) {
        self.call_port(tag, port, method, args, false);
    }

    pub fn chat_port_call(self: Pin<&mut Self>, tag: &QString, port: &QString, method: &QString, args: &QString) {
        self.call_port(tag, port, method, args, true);
    }

    pub fn kept_answer(&self, port: &QString, method: &QString, args: &QString, for_chat: bool) -> QString {
        let Ok(mut args) = serde_json::from_str::<Value>(&args.to_string()) else { return QString::default() };
        if for_chat {
            let Some(thread_id) = self.rust().shared.chat_id() else { return QString::default() };
            args["threadId"] = json!(thread_id);
        }
        let question = answers::question(&self.server().to_string(), &port.to_string(), &method.to_string(), &args);
        let last = question.and_then(|question| ANSWERS.last(&question));
        last.map_or_else(QString::default, |last| QString::from(&*last))
    }

    /// One call of a port for a page, answered as `portAnswered`; `for_chat` adds the open chat's `threadId`.
    fn call_port(self: Pin<&mut Self>, tag: &QString, port: &QString, method: &QString, args: &QString, for_chat: bool) {
        let qt = self.qt_thread();
        let (tag, port, method) = (tag.to_string(), port.to_string(), method.to_string());
        let said = move |failed: bool, answer: String| {
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                session.port_answered(QString::from(tag.as_str()), failed, QString::from(answer.as_str()))
            });
        };
        if !(port.starts_with("A0.") || port.starts_with("A1.")) || method.is_empty() {
            said(true, format!("No such call: {port} {method}."));
            return;
        }
        let Ok(mut args) = serde_json::from_str::<Value>(&args.to_string()) else {
            said(true, "The call's arguments are not JSON.".to_owned());
            return;
        };
        if !args.is_object() {
            said(true, "The call's arguments are not an object.".to_owned());
            return;
        }
        let shared = Arc::clone(&self.rust().shared);
        if for_chat {
            let Some(thread_id) = shared.chat_id() else {
                said(true, "Open a chat first: omp runs MCP servers inside a chat.".to_owned());
                return;
            };
            args["threadId"] = json!(thread_id);
        }
        let server = self.server().to_string();
        // What is typed into a page of the browser goes out in the order it was typed: tasks overtake one another.
        let in_order = port == "A0.browser" && method == "input";
        let going = async move {
            // A Workbench post (the Dashboard's reply box) is sent once even on a bad link, as `threadsCall` sends it.
            if port == threads::PORT && (method == "open" || method == "message") {
                match post_once(&shared, &method, args, None, None).await {
                    Ok((result, _)) => said(false, result.to_string()),
                    Err(failure) => said(true, failure),
                }
                return;
            }
            // A message to a helper: it would read one that was sent twice, twice.
            if port == "A0.chatSession" && matches!(args["method"].as_str(), Some("steer_subagent" | "wake_subagent")) {
                match tell_helper(&shared, &server, args).await {
                    Ok(answer) => said(false, answer.to_string()),
                    Err(failure) => said(true, failure),
                }
                return;
            }
            let question = answers::question(&server, &port, &method, &args);
            let kept_under = answers::kept_under(&server, &port, &method, &args);
            // The same, asked by another part of the page beside it: one goes, over a slow link each took its time.
            let mut going = question.as_deref().map(|question| ON_THEIR_WAY.join(question, omp_core::client::news()));
            if let Some(Joined::Another(answer)) = &mut going {
                if let Ok(answer) = answer.recv().await {
                    said(false, answer.to_string());
                    return;
                }
            }
            match ask(&shared, &port, &method, args).await {
                Ok(result) => {
                    let result: Arc<str> = result.to_string().into();
                    if let Some(question) = kept_under {
                        ANSWERS.keep(&question, &result);
                    }
                    if let Some(Joined::First(first)) = going {
                        first.answered(&result);
                    }
                    said(false, result.to_string());
                }
                Err(failure) => said(true, failure.to_string()),
            }
        };
        if !in_order {
            runtime().spawn(going);
            return;
        }
        let _within = runtime().enter();
        if let Some(rest) = omp_core::client::begun(going) {
            runtime().spawn(rest);
        }
    }

    pub fn press(mut self: Pin<&mut Self>, tag: &QString, change: &QString) {
        let (tag, change) = (tag.to_string(), serde_json::from_str::<Value>(&change.to_string()).unwrap_or_default());
        let [kind, on] = ["kind", "on"].map(|part| change[part].as_str().unwrap_or_default().to_owned());
        let shared = Arc::clone(&self.rust().shared);
        let lane = if change["inOrder"] == true { kind.clone() } else { format!("{kind} {on}") };
        let shows = json!({ "kind": kind, "on": on, "makes": change["makes"] });
        let turn = shared.page_presses.lock().unwrap().press(&on, shows, &lane);
        self.as_mut().set_presses(QString::from(presses_shown(&shared).as_str()));
        let (qt, server) = (self.qt_thread(), self.server().to_string());
        runtime().spawn(async move {
            let (change, asked, server) = (&change, &shared, &server);
            let step = |call: &Value| {
                let [port, method] = [0, 1].map(|at| call[at].as_str().unwrap_or_default().to_owned());
                let args = call[2].clone();
                // Kept: a page that reads its list again is shown what is kept first, and had what was removed back until the
                // server's answer.
                async move { ask_keeping(asked, server, &port, &method, args).await }
            };
            let sending = async {
                let (mut answer, mut any) = (Ok(Value::Null), false);
                for call in change["steps"].as_array().into_iter().flatten() {
                    answer = step(call).await;
                    if answer.is_err() {
                        break;
                    }
                    any = true;
                }
                if any && change["last"].is_array() {
                    let _ = step(&change["last"]).await;
                }
                answer
            };
            // What was pressed shows until what is read after it is there.
            let said = |answer: Result<Value, CallError>| async {
                let (failed, answer) = match answer {
                    Ok(_) if change["read"].is_array() => (false, step(&change["read"]).await.unwrap_or(Value::Null).to_string()),
                    Ok(answer) => (false, answer.to_string()),
                    Err(why) => (true, why.to_string()),
                };
                let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                    session.port_answered(QString::from(tag.as_str()), failed, QString::from(answer.as_str()))
                });
            };
            pressed::send(&shared.page_presses, turn, sending, said, || show_presses(&qt, &shared)).await;
        });
    }

    pub fn give_job(mut self: Pin<&mut Self>, tag: &QString, agent: &QString, text: &QString, images: &QString) {
        self.as_mut().give_jobs_again();
        let [tag, agent, text, images] = [tag, agent, text, images].map(ToString::to_string);
        let images: Vec<Value> = serde_json::from_str(&images).unwrap_or_default();
        let (server, call) = (self.server().to_string(), follow::new_send_id());
        let job = json!({ "server": one_name(&server), "call": call, "at": now(), "agent": agent, "text": text, "images": images });
        jobs_given(|jobs| jobs.push(job));
        self.send_job(tag, call, agent, text, images);
    }

    /// The jobs that an earlier run of the app had given go on: the server takes each of them once.
    pub(crate) fn give_jobs_again(mut self: Pin<&mut Self>) {
        static AGAIN: AtomicBool = AtomicBool::new(false);
        if AGAIN.swap(true, Ordering::SeqCst) {
            return;
        }
        let server = self.server().to_string();
        for job in jobs_given(|jobs| jobs.clone()).unwrap_or_default() {
            if job["server"] != one_name(&server) {
                continue;
            }
            let [call, agent, text] = ["call", "agent", "text"].map(|key| job[key].as_str().unwrap_or_default().to_owned());
            let images = job["images"].as_array().cloned().unwrap_or_default();
            if now() - job["at"].as_i64().unwrap_or(0) > outbox::KEPT_FOR_MS as i64 {
                jobs_given(|jobs| jobs.retain(|each| *each != job));
                for_box_again(&self.qt_thread(), format!("new:agent:{agent}"), &text, "it waited for a day", &images);
            } else {
                self.as_mut().send_job("given before".to_owned(), call, agent, text, images);
            }
        }
    }

    fn send_job(mut self: Pin<&mut Self>, tag: String, call: String, agent: String, text: String, images: Vec<Value>) {
        let (shared, server) = (Arc::clone(&self.rust().shared), self.server().to_string());
        let ahead = pictures_ahead(&server);
        ahead.claim(&images);
        let shows = json!({ "kind": "jobs given", "on": call, "makes": { "agent": agent, "text": text } });
        let turn = shared.page_presses.lock().unwrap().press(&call, shows, &call);
        self.as_mut().set_presses(QString::from(presses_shown(&shared).as_str()));
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let (asked, id, sent) = (&shared, &agent, &call);
            let sending = async {
                let ready = ahead.ready(&images).await;
                let sized = ready.as_ref().map(|ready| pictures_ahead::with_sizes(&text, &ready.sizes));
                let words = sized.as_ref().unwrap_or(&text);
                let give = |images: &[Value]| {
                    let mut args = json!({ "id": id, "text": words, "call": sent });
                    if !images.is_empty() {
                        args["images"] = json!(images);
                    }
                    ask(asked, AGENTS_PORT, "give", args)
                };
                let Some(ready) = &ready else { return give(&images).await };
                match give(&ready.named).await {
                    gone if picture_gone(&gone) => give(&ready.inside).await,
                    answer => answer,
                }
            };
            let said = |answer: Result<Value, CallError>| async {
                // A window that closed gave it up, not the server: it goes on as the app starts again.
                if answer.is_ok() || !asked.closed.load(Ordering::SeqCst) {
                    jobs_given(|jobs| jobs.retain(|job| job["call"] != *sent));
                }
                let (failed, answer) = match answer {
                    Ok(job) => {
                        ahead.forget(&images);
                        let page = ask_keeping(asked, &server, AGENTS_PORT, "read", json!({ "id": id })).await.unwrap_or(Value::Null);
                        (false, json!({ "call": sent, "job": job["id"], "page": page }).to_string())
                    }
                    Err(why) => {
                        again_in_box(asked, &images);
                        for_box_again(&qt, format!("new:agent:{id}"), &text, &why.to_string(), &images);
                        (true, why.to_string())
                    }
                };
                let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                    session.port_answered(QString::from(tag.as_str()), failed, QString::from(answer.as_str()))
                });
            };
            pressed::send(&shared.page_presses, turn, sending, said, || show_presses(&qt, &shared)).await;
        });
    }

    pub fn send_app_log(self: Pin<&mut Self>) {
        let qt = self.qt_thread();
        let said = move |file: String, problem: String| {
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                session.app_log_sent(QString::from(file.as_str()), QString::from(problem.as_str()))
            });
        };
        let Some(connection) = self.rust().shared.connection() else {
            said(String::new(), "The app is not connected to its server.".to_owned());
            return;
        };
        runtime().spawn(async move {
            let text = omp_core::kept::state_file(omp_core::applog::FILE)
                .map(|path| omp_core::applog::tail(&path, omp_core::applog::SEND_CHARS))
                .unwrap_or_default();
            let asked = json!({ "client": "omp-desktop", "version": VERSION, "text": text });
            match connection.call("A0.app", "reportClientLog", asked).await {
                Ok(saved) => said(saved["fileName"].as_str().unwrap_or_default().to_owned(), String::new()),
                Err(failure) => said(String::new(), failure.to_string()),
            }
        });
    }

    /// Runs a change on the files port and says how it ended (`filesActed`): `work` answers the detail, or the failure.
    fn files_act<F, Fut>(self: Pin<&mut Self>, action: &'static str, folder: String, path: String, work: F)
    where
        F: FnOnce(Arc<Connection>) -> Fut + Send + 'static,
        Fut: std::future::Future<Output = Result<String, (String, String)>> + Send + 'static,
    {
        let connection = self.rust().shared.connection();
        self.files_acting(action, folder, path, async move {
            // Without a link it says so, as any other failure: a delete would seem done.
            match connection {
                Some(connection) => work(connection).await,
                None => Err((String::new(), NO_LINK.to_owned())),
            }
        });
    }

    fn files_acting(
        self: Pin<&mut Self>,
        action: &'static str,
        folder: String,
        path: String,
        work: impl std::future::Future<Output = Result<String, (String, String)>> + Send + 'static,
    ) {
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let ended = work.await;
            let (detail, code, message) = match ended {
                Ok(detail) => (detail, String::new(), String::new()),
                Err((code, message)) => (String::new(), code, message),
            };
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                let text = |value: &str| QString::from(value);
                session.files_acted(text(action), text(&folder), text(&path), text(&detail), text(&code), text(&message));
            });
        });
    }

    pub fn make_directory(self: Pin<&mut Self>, folder: &QString, path: &QString) {
        let (folder, path) = (folder.to_string(), path.to_string());
        let asked = json!({ "folder": folder, "path": path });
        self.files_act("mkdir", folder, path, move |connection| async move {
            connection.call(files::WORKSPACE_FILES, "createDirectory", asked).await.map(|_| String::new()).map_err(failure_of)
        });
    }

    pub fn make_file(self: Pin<&mut Self>, folder: &QString, path: &QString) {
        let (folder, path) = (folder.to_string(), path.to_string());
        let (at, name) = (folder.clone(), path.clone());
        let (shared, server) = (Arc::clone(&self.rust().shared), self.server().to_string());
        self.files_act("newfile", folder, path, move |_| async move {
            let mut empty = std::io::empty();
            upload::write_file(&|method, args| files_step(&shared, &server, method, args, || false), &at, &name, &mut empty, 0, &upload::Expect::Absent, |_| (), || false)
                .await
                .map_err(|failure| (failure.code, failure.message))
        });
    }

    pub fn move_file(self: Pin<&mut Self>, folder: &QString, from: &QString, to: &QString) {
        let (folder, from, to) = (folder.to_string(), from.to_string(), to.to_string());
        let asked = json!({ "folder": folder, "from": from, "to": to });
        self.files_act("move", folder, from, move |connection| async move {
            connection.call(files::WORKSPACE_FILES, "move", asked).await.map(|_| to).map_err(failure_of)
        });
    }

    pub fn trash_file(self: Pin<&mut Self>, folder: &QString, path: &QString) {
        let (folder, path) = (folder.to_string(), path.to_string());
        let asked = json!({ "folder": folder, "path": path });
        self.files_act("trash", folder, path, move |connection| async move {
            let trashed = connection.call(files::WORKSPACE_FILES, "trash", asked).await.map_err(failure_of)?;
            Ok(trashed["trashId"].as_str().unwrap_or_default().to_owned())
        });
    }

    pub fn restore_file(self: Pin<&mut Self>, trash_id: &QString) {
        let asked = json!({ "trashId": trash_id.to_string() });
        self.files_act("restore", String::new(), String::new(), move |connection| async move {
            let back = connection.call(files::WORKSPACE_FILES, "restore", asked).await.map_err(failure_of)?;
            Ok(back["path"].as_str().unwrap_or_default().to_owned())
        });
    }

    pub fn download_file(self: Pin<&mut Self>, folder: &QString, path: &QString, dest: &QString) -> i32 {
        let shared = Arc::clone(&self.rust().shared);
        let id = shared.next_transfer.fetch_add(1, Ordering::SeqCst) + 1;
        let cancelled = Arc::new(AtomicBool::new(false));
        shared.transfers.lock().unwrap().insert(id, Arc::clone(&cancelled));
        let (folder, path, dest) = (folder.to_string(), path.to_string(), PathBuf::from(dest.to_string()));
        let (at, name) = (folder.clone(), path.clone());
        let origin = self.server().to_string();
        let qt = self.qt_thread();
        self.files_act("download", folder, path, move |connection| async move {
            let call = |method: &'static str, args: Value| {
                let connection = Arc::clone(&connection);
                async move { connection.call(files::WORKSPACE_FILES, method, args).await.map_err(|e| e.to_string()) }
            };
            let stop = || cancelled.load(Ordering::SeqCst);
            let small = connection.has_capability("host.file-open");
            let saved = async {
                // A small file comes in one answer: its link took a connection of its own, four round trips for a few KB.
                if small {
                    let file = files::open(&at, &name, files::CHUNK_BYTES, true, &call).await?;
                    if stop() {
                        return Err(download::STOPPED.to_owned());
                    }
                    if let Some(bytes) = file.bytes {
                        return download::write_whole(&dest, &bytes);
                    }
                }
                match download::link(&origin, &at, &name, &call).await? {
                    Some(link) => {
                        let size = link.size;
                        let got = |bytes: u64| {
                            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                                session.download_got(id, bytes as f64, size as f64)
                            });
                        };
                        download::fetch(&link.url, &dest, got, &stop).await
                    }
                    None => files::download(&at, &name, &dest, &call).await,
                }
            }
            .await;
            shared.transfers.lock().unwrap().remove(&id);
            saved
                .map(|()| dest.display().to_string())
                .map_err(|message| (if stop() { "cancelled".to_owned() } else { String::new() }, message))
        });
        id
    }

    pub fn open_sent(mut self: Pin<&mut Self>, chat: &QString, name: &QString) {
        let link = self.chat_link();
        let shared = Arc::clone(&self.rust().shared);
        let (chat, name) = (chat.to_string(), name.to_string());
        let opened = Arc::clone(&self.rust().file_generation);
        let mine = opened.fetch_add(1, Ordering::SeqCst) + 1;
        // The viewer is there at once; which folder it is comes from the server.
        let mut viewed = json!({ "folder": "", "path": name, "name": name, "readOnly": true, "state": "reading" });
        self.as_mut().set_viewed_file(QString::from(viewed.to_string().as_str()));
        self.as_mut().leave_viewed();
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let folder = match link {
                _ if !chat.is_empty() => attachments::chat_folder(&shared, &chat).await,
                Some((thread_id, connection)) => upload::local_folder(&connection, &thread_id).await,
                None => Err(NO_LINK.to_owned()),
            };
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                if opened.load(Ordering::SeqCst) != mine {
                    return;
                }
                match folder {
                    Ok(folder) => session.show_file(folder, name, true, false, false),
                    Err(why) => {
                        viewed["state"] = json!("failed");
                        viewed["error"] = json!(why);
                        session.set_viewed_file(QString::from(viewed.to_string().as_str()));
                    }
                }
            });
        });
    }

    pub fn search_older_chats(self: Pin<&mut Self>, on: bool) {
        let shared = Arc::clone(&self.rust().shared);
        let (qt, generation) = (self.qt_thread(), Arc::clone(&self.rust().generation));
        let mine = generation.load(Ordering::SeqCst);
        shared.list.lock().unwrap().set_searching(on);
        publish_chat_list(&qt, &shared, &generation, mine);
        read_older_chats(&qt, &shared, &generation, mine, shared.connection());
    }

    pub fn name_open_chat(self: Pin<&mut Self>) -> bool {
        let shared = Arc::clone(&self.rust().shared);
        let open = shared.chat.lock().unwrap().as_ref().map(|chat| (chat.thread_id.clone(), chat.session_file.clone()));
        let (Some((thread_id, Some(file))), Some(connection)) = (open, shared.connection()) else { return false };
        let qt = self.qt_thread();
        runtime().spawn(async move {
            // A file that cannot be read leaves the name the window has.
            let Ok(row) = connection.call(SESSION_FILES, "readSessionRow", json!({ "sessionFile": file })).await else { return };
            let title = omp_core::chat_list::title_of(&row);
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                session.chat_named(QString::from(thread_id.as_str()), QString::from(title.as_str()))
            });
        });
        true
    }

    pub fn upload_file(self: Pin<&mut Self>, folder: &QString, path: &QString, local: &QString, overwrite: bool) -> i32 {
        let shared = Arc::clone(&self.rust().shared);
        let id = shared.next_transfer.fetch_add(1, Ordering::SeqCst) + 1;
        let cancelled = Arc::new(AtomicBool::new(false));
        shared.transfers.lock().unwrap().insert(id, Arc::clone(&cancelled));
        let (folder, path, local) = (folder.to_string(), path.to_string(), PathBuf::from(local.to_string()));
        let (at, name) = (folder.clone(), path.clone());
        let qt = self.qt_thread();
        let server = self.server().to_string();
        // One picked while the line is away goes once it is back.
        self.files_acting("upload", folder, path, async move {
            let written = async {
                let mut file = std::fs::File::open(&local).map_err(|error| (String::new(), format!("{}: {error}", local.display())))?;
                let size = file.metadata().map_err(|error| (String::new(), error.to_string()))?.len();
                let expect = if overwrite { upload::Expect::Any } else { upload::Expect::Absent };
                let sent = |bytes: u64| {
                    let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.upload_sent(id, bytes as f64, size as f64));
                };
                let stop = || cancelled.load(Ordering::SeqCst);
                upload::write_file(&|method, args| files_step(&shared, &server, method, args, &stop), &at, &name, &mut file, size, &expect, sent, &stop)
                    .await
                    .map_err(|failure| (if stop() { "cancelled".to_owned() } else { failure.code }, failure.message))
            }
            .await;
            shared.transfers.lock().unwrap().remove(&id);
            written.map(|_| id.to_string())
        });
        id
    }

    pub fn cancel_transfer(&self, id: i32) {
        if let Some(cancelled) = self.rust().shared.transfers.lock().unwrap().get(&id) {
            cancelled.store(true, Ordering::SeqCst);
        }
    }

    pub fn local_size(&self, local: &QString) -> f64 {
        std::fs::metadata(local.to_string()).map_or(-1.0, |meta| meta.len() as f64)
    }

    pub fn equation(&self, tex: &QString, display: bool, color: &QString, px: f64, x_height: f64) -> QString {
        let Some(drawn) = omp_core::math::equation(&tex.to_string(), display, &color.to_string(), px, x_height) else {
            return QString::default();
        };
        let view = json!({ "url": drawn.url, "width": drawn.width, "height": drawn.height, "baseline": drawn.baseline });
        QString::from(view.to_string().as_str())
    }

    pub fn diagram(&self, source: &QString, colors: &QString) -> QString {
        let colors: Value = serde_json::from_str(&colors.to_string()).unwrap_or(Value::Null);
        let text = |name: &str, fallback: &str| colors[name].as_str().unwrap_or(fallback).to_owned();
        let colors = omp_core::diagram::DiagramColors {
            dark: colors["dark"].as_bool().unwrap_or(true),
            background: text("background", "#161619"),
            surface: text("surface", "#1d1d21"),
            text: text("text", "#ededed"),
            muted: text("muted", "#8a8a92"),
            border: text("border", "#55555c"),
            font: text("font", "sans-serif"),
        };
        let (source, qt) = (source.to_string(), self.qt_thread());
        let asked = source.clone();
        let told = move || {
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.diagram_drawn(QString::from(asked.as_str())));
        };
        let view = match omp_core::diagram::ask(&source, &colors, told) {
            omp_core::diagram::Asked::Drawing => json!({ "drawing": true }),
            omp_core::diagram::Asked::Drawn(None) => return QString::default(),
            omp_core::diagram::Asked::Drawn(Some(drawn)) => json!({ "url": drawn.url, "width": drawn.width, "height": drawn.height }),
        };
        QString::from(view.to_string().as_str())
    }

    pub fn card_start(self: Pin<&mut Self>, program: &QString, names: &QString) -> QString {
        let shared = Arc::clone(&self.rust().shared);
        let id = format!("card{}", shared.next_card.fetch_add(1, Ordering::SeqCst));
        let qt = self.qt_thread();
        let replied = id.clone();
        let card = omp_core::cards::run(program.to_string(), names.to_string(), move |replies| {
            let id = replied.clone();
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                session.card_replied(QString::from(id.as_str()), QString::from(replies.as_str()));
            });
        });
        shared.cards.lock().unwrap().insert(id.clone(), card);
        QString::from(id.as_str())
    }

    pub fn card_call(&self, id: &QString, handle: i32, args: &QString) {
        if let (Some(card), Ok(handle)) = (self.rust().shared.cards.lock().unwrap().get(&id.to_string()), u32::try_from(handle)) {
            card.call(handle, args.to_string());
        }
    }

    pub fn card_stop(&self, id: &QString) {
        self.rust().shared.cards.lock().unwrap().remove(&id.to_string());
    }

    pub fn svg_image(&self, svg: &QString) -> QString {
        let svg = svg.to_string();
        let Some((width, height)) = omp_core::diagram::svg_size(&svg) else {
            return QString::default();
        };
        let url = omp_core::diagram::svg_url(&svg);
        QString::from(json!({ "url": url, "width": width, "height": height }).to_string().as_str())
    }

    pub fn zone_minutes(&self, zone: &QString) -> f64 {
        crate::zone::zone_minutes(&zone.to_string())
    }

    pub fn time_zone(&self) -> QString {
        QString::from(local::time_zone().as_str())
    }

    pub fn home_folder(&self) -> QString {
        let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/"));
        QString::from(files::file_url(&home).unwrap_or_default().as_str())
    }

    /// The look shown now in this window: the theme, the style, and whether tool runs group (redrawing the open chat
    /// when that changes).
    fn show_look_here(mut self: Pin<&mut Self>, look: &Value) {
        let shared = Arc::clone(&self.rust().shared);
        let ungrouped = look["groupTools"] == false;
        if shared.ungrouped.swap(ungrouped, Ordering::SeqCst) != ungrouped {
            if let Some(chat) = shared.chat.lock().unwrap().as_ref() {
                let _ = chat.commands.send(Command::Regroup);
            }
        }
        keep_shown_look(look);
        self.as_mut().set_look(QString::from(look.to_string().as_str()));
    }

    pub fn choose_look_scope(mut self: Pin<&mut Self>, scope: &QString) {
        let Some(path) = omp_core::kept::state_file(omp_core::kept::LOOK) else { return };
        let scope = if scope.to_string() == "device" { "device" } else { "global" };
        let shown = if scope == "device" {
            omp_core::kept::device_look(&path)
                .unwrap_or_else(|| serde_json::from_str(&self.look().to_string()).unwrap_or_else(|_| json!({})))
        } else {
            self.rust().shared.server_look.lock().unwrap().0.clone()
        };
        omp_core::kept::keep_look(&path, scope, (scope == "device").then_some(&shown));
        self.as_mut().set_look_scope(QString::from(scope));
        let shown = if shown.is_object() { shown } else { json!({}) };
        self.show_look_here(&shown);
    }

    pub fn change_look(mut self: Pin<&mut Self>, look: &QString) {
        let Ok(look) = serde_json::from_str::<Value>(&look.to_string()) else { return };
        if !look.is_object() {
            return;
        }
        self.as_mut().show_look_here(&look);
        let Some(path) = omp_core::kept::state_file(omp_core::kept::LOOK) else { return };
        if omp_core::kept::look_scope(&path) == "device" {
            omp_core::kept::keep_look(&path, "device", Some(&look));
            return;
        }
        let shared = Arc::clone(&self.rust().shared);
        *shared.unsent_look.lock().unwrap() = Some(look);
        runtime().spawn(send_look(self.qt_thread(), shared));
    }

    pub fn qr_rows(&self, text: &QString) -> QString {
        let rows = omp_core::qr::rows(&text.to_string()).unwrap_or_default();
        QString::from(json!(rows).to_string().as_str())
    }

    pub fn save_download(&self, name: &QString, text: &QString) -> QString {
        let answer = match upload::save_new(&upload::downloads_dir(), &name.to_string(), &text.to_string()) {
            Ok(path) => json!({ "path": path.to_string_lossy() }),
            Err(error) => json!({ "error": error.to_string() }),
        };
        QString::from(answer.to_string().as_str())
    }

    pub fn save_file(self: Pin<&mut Self>, folder: &QString, path: &QString, text: &QString, hash: &QString, absent: bool) {
        let (folder, path, text, hash) = (folder.to_string(), path.to_string(), text.to_string(), hash.to_string());
        FILES.lock().unwrap().forget(&files_place(&self.server().to_string(), &folder, &path));
        let qt = self.qt_thread();
        let (shared, server) = (Arc::clone(&self.rust().shared), self.server().to_string());
        runtime().spawn(async move {
            let (outcome, hash, message) = match shared.connection() {
                None => ("failed", String::new(), NO_LINK.to_owned()),
                Some(_) => {
                    let call = |method: &'static str, args: Value| files_step(&shared, &server, method, args, || false);
                    let expected = (!absent).then_some(hash.as_str());
                    match save::save_text(&call, &folder, &path, &text, expected).await {
                        Ok(Saved::Saved(hash)) => {
                            // The window forgets what it kept of the file it shows, which may be another one by now.
                            let kept = kept::unsaved_file(&folder, &path);
                            if let Some(kept) = kept.filter(|kept| kept::unsaved(kept, &folder, &path).is_some_and(|(words, _)| words == text)) {
                                kept::forget_unsaved(&kept);
                            }
                            ("saved", hash, String::new())
                        }
                        Ok(Saved::Conflict) => ("conflict", String::new(), String::new()),
                        Err(failure) => ("failed", String::new(), failure.message),
                    }
                }
            };
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                session.file_saved(
                    QString::from(folder.as_str()),
                    QString::from(path.as_str()),
                    QString::from(outcome),
                    QString::from(hash.as_str()),
                    QString::from(message.as_str()),
                );
            });
        });
    }

    pub fn settle_conflict(self: Pin<&mut Self>, folder: &QString, path: &QString, choice: &QString, mine: &QString) {
        let Some(choice) = save::Choice::named(&choice.to_string()) else { return };
        let (folder, path, mine) = (folder.to_string(), path.to_string(), mine.to_string());
        FILES.lock().unwrap().forget(&files_place(&self.server().to_string(), &folder, &path));
        let qt = self.qt_thread();
        let (shared, server) = (Arc::clone(&self.rust().shared), self.server().to_string());
        runtime().spawn(async move {
            let settled = match shared.connection() {
                None => Err(NO_LINK.to_owned()),
                Some(_) => {
                    let call = |method: &'static str, args: Value| files_step(&shared, &server, method, args, || false);
                    save::resolve_conflict(choice, &call, &folder, &path, &mine, save::At::now())
                        .await
                        .map_err(|failure| failure.message)
                }
            };
            let disk = |disk: save::Disk| (disk.hash.unwrap_or_default(), disk.text);
            // outcome, hash, disk text, copy, message
            let (outcome, hash, text, copy, message) = match settled {
                Ok(save::Outcome::Overwritten { hash }) => ("overwritten", hash, String::new(), String::new(), String::new()),
                Ok(save::Outcome::Copied { copy, disk: found }) => {
                    let (hash, text) = disk(found);
                    ("copied", hash, text, copy, String::new())
                }
                Ok(save::Outcome::Discarded { disk: found }) => {
                    let (hash, text) = disk(found);
                    ("discarded", hash, text, String::new(), String::new())
                }
                Ok(save::Outcome::Compare { disk: found }) => {
                    let (hash, text) = disk(found);
                    ("compare", hash, text, String::new(), String::new())
                }
                Err(message) => ("failed", String::new(), String::new(), String::new(), message),
            };
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                session.conflict_settled(
                    QString::from(folder.as_str()),
                    QString::from(path.as_str()),
                    QString::from(outcome),
                    QString::from(hash.as_str()),
                    QString::from(text.as_str()),
                    QString::from(copy.as_str()),
                    QString::from(message.as_str()),
                );
            });
        });
    }

    pub fn stat_file(self: Pin<&mut Self>, folder: &QString, path: &QString) {
        let Some(connection) = self.rust().shared.connection() else { return };
        let (folder, path) = (folder.to_string(), path.to_string());
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let asked = json!({ "folder": folder, "path": path });
            let (hash, gone) = match connection.call(files::WORKSPACE_FILES, "stat", asked).await {
                Ok(stat) => (stat["hash"].as_str().unwrap_or_default().to_owned(), false),
                Err(CallError::App(error)) if error.code == "not_found" => (String::new(), true),
                // Not read: nothing is told, as the web's viewer lets it pass.
                Err(_) => return,
            };
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                session.file_statted(QString::from(folder.as_str()), QString::from(path.as_str()), QString::from(hash.as_str()), gone);
            });
        });
    }

    pub fn keep_unsaved(&self, folder: &QString, path: &QString, text: &QString, hash: &QString) {
        let (folder, path, text, hash) = (folder.to_string(), path.to_string(), text.to_string(), hash.to_string());
        runtime().spawn(async move {
            if let Some(file) = omp_core::kept::unsaved_file(&folder, &path) {
                let hash = (!hash.is_empty()).then_some(hash.as_str());
                omp_core::kept::keep_unsaved(&file, &folder, &path, &text, hash);
            }
        });
    }

    pub fn forget_unsaved(&self, folder: &QString, path: &QString) {
        if let Some(file) = omp_core::kept::unsaved_file(&folder.to_string(), &path.to_string()) {
            runtime().spawn(async move { omp_core::kept::forget_unsaved(&file) });
        }
    }

    pub fn read_jobs(mut self: Pin<&mut Self>) {
        if self.chat_jobs().is_empty() {
            if let Some(last) = self.last_of_chat(Panel::Jobs) {
                self.as_mut().set_chat_jobs(last);
            }
        }
        // A chat not sent yet has no omp, so no jobs; the next read after its first message finds them.
        let Some((thread_id, connection)) = self.chat_link() else {
            self.set_chat_jobs(QString::from(r#"{"jobs":{"running":[],"recent":[]},"problem":null,"older":false}"#));
            return;
        };
        if connection.has_capability("host.status") {
            self.follow_chat(Panel::Jobs, thread_id, connection);
        } else {
            self.chat_read(
                |thread_id, connection| async move { read_jobs_now(&connection, &thread_id).await },
                |session, shown| session.set_chat_jobs(shown),
            );
        }
    }

    pub fn stop_jobs(self: Pin<&mut Self>) {
        self.stop_following(Panel::Jobs);
    }

    pub fn inspect_job(self: Pin<&mut Self>, id: &QString) {
        let id = id.to_string();
        if id.is_empty() {
            *self.rust().job_asked.lock().unwrap() = None;
            self.set_job_detail(QString::default());
            return;
        }
        let Some((thread_id, connection)) = self.chat_link() else { return };
        let asked = Arc::clone(&self.rust().job_asked);
        if asked.lock().unwrap().replace(id.clone()).as_ref() == Some(&id) {
            return;
        }
        let qt = self.qt_thread();
        let (chats, mine) = (Arc::clone(&self.rust().chat_generation), self.rust().chat_generation.load(Ordering::SeqCst));
        runtime().spawn(async move {
            let shown = match models::request(&connection, &thread_id, "inspect_job", json!({ "jobId": id })).await {
                Ok(answer) => json!({ "id": id, "job": answer["job"] }),
                Err(error) => json!({ "id": id, "problem": format!("Could not read the job: {error}") }),
            };
            {
                let mut asked = asked.lock().unwrap();
                if asked.as_ref() == Some(&id) {
                    *asked = None;
                }
            }
            let still = Arc::clone(&chats);
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                if still.load(Ordering::SeqCst) == mine {
                    session.set_job_detail(QString::from(shown.to_string().as_str()));
                }
            });
        });
    }

    pub fn cancel_job(self: Pin<&mut Self>, id: &QString) {
        let id = id.to_string();
        let shared = Arc::clone(&self.rust().shared);
        let Some(thread_id) = shared.chat_id() else { return };
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let cancelled = match link_for(&shared, &thread_id, ACT_WITHIN).await {
                Ok(connection) => models::request(&connection, &thread_id, "cancel_job", json!({ "jobId": id })).await.map_err(|error| error.to_string()),
                Err(why) => Err(why),
            };
            let problem = match cancelled {
                Ok(answer) if answer["cancelled"] == false => Some("This job no longer runs.".to_owned()),
                Ok(_) => None,
                Err(why) => Some(format!("Could not cancel the job: {why}")),
            };
            let _ = qt.on_window(move |mut session: Pin<&mut qobject::Session>| {
                if session.chat_id().to_string() != thread_id {
                    return;
                }
                if let Some(problem) = problem {
                    session.as_mut().set_job_detail(QString::from(json!({ "id": id, "problem": problem }).to_string().as_str()));
                }
                session.read_jobs();
            });
        });
    }

    /// Pause all chats or Resume all (omp's `/pause` in every chat the server runs), and what came of it in
    /// `pauseAllSaid`, as the web's `pauseAllChats` says it.
    pub fn pause_all(self: Pin<&mut Self>, paused: bool) {
        let Some(connection) = self.rust().shared.connection.lock().unwrap().clone() else { return };
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let said = match connection.call("A0.chatSession", "pauseAll", json!({ "paused": paused })).await {
                Ok(answer) => {
                    let chats = answer["chats"].as_i64().unwrap_or(0);
                    let text = match chats {
                        0 => "No chat is running.".to_owned(),
                        _ => format!(
                            "{} {chats} {}.",
                            if paused { "Paused" } else { "Resumed" },
                            if chats == 1 { "chat" } else { "chats" }
                        ),
                    };
                    json!({ "text": text, "failed": false })
                }
                Err(CallError::App(error)) if error.code == "invalid_args" || error.code == "not_found" => {
                    json!({ "text": "This app server cannot pause every chat yet; it needs an update.", "failed": true })
                }
                Err(error) => json!({ "text": error.to_string(), "failed": true }),
            };
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                session.set_pause_all_said(QString::from(said.to_string().as_str()));
            });
        });
    }

    /// Runs `work` for the open chat on the runtime and puts what it answers into one of the chat's properties (`set`),
    /// unless another chat opened meanwhile.
    fn chat_read<F, Fut>(self: Pin<&mut Self>, work: F, set: fn(Pin<&mut qobject::Session>, QString))
    where
        F: FnOnce(String, Arc<Connection>) -> Fut + Send + 'static,
        Fut: std::future::Future<Output = Value> + Send + 'static,
    {
        let Some((thread_id, connection)) = self.chat_link() else { return };
        let qt = self.qt_thread();
        let (chats, mine) = (Arc::clone(&self.rust().chat_generation), self.rust().chat_generation.load(Ordering::SeqCst));
        runtime().spawn(async move {
            let shown = work(thread_id, connection).await.to_string();
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                if chats.load(Ordering::SeqCst) == mine {
                    set(session, QString::from(shown.as_str()));
                }
            });
        });
    }

    /// On a server with the status hub (`host.status`) the chat's numbers are followed, not read: its `stats` section is
    /// read once and then pushed when it changes (the server reads it locally each second while followed). Asking for
    /// the chat's whole state every 10 s while it worked cost 37 KB a call over the owner's link (Dec 21) for one
    /// figure. A later call for the same chat does nothing; one after the link reopened follows again.
    pub fn read_usage(mut self: Pin<&mut Self>) {
        if self.chat_usage().is_empty() {
            if let Some(last) = self.last_of_chat(Panel::Usage) {
                self.as_mut().set_chat_usage(last);
            }
        }
        let Some((thread_id, connection)) = self.chat_link() else { return };
        if connection.has_capability("host.status") {
            self.follow_chat(Panel::Usage, thread_id, connection);
        } else {
            self.chat_read(
                |thread_id, connection| async move { read_usage_now(&connection, &thread_id).await },
                |session, shown| session.set_chat_usage(shown),
            );
        }
    }

    pub fn stop_usage(self: Pin<&mut Self>) {
        self.stop_following(Panel::Usage);
    }

    /// What this computer keeps of what the panels were shown (`LastShown`), for the server shown.
    fn last_shown(&self) -> LastShown {
        self.rust().shared.last_shown()
    }

    /// What the open chat's panel showed last.
    fn last_of_chat(&self, panel: Panel) -> Option<QString> {
        self.last_shown().get(&panel_shown(panel, &self.rust().shared.chat_id()?))
    }

    fn show_threads(mut self: Pin<&mut Self>, list: &ListShown) {
        self.as_mut().set_thread_ids(QString::from(list.ids.as_str()));
        self.as_mut().set_threads_waiting(list.waiting);
        self.set_threads(QString::from(list.json.as_str()));
    }

    /// What follows the server shows what it showed last, until the server says how it is now.
    fn show_last(mut self: Pin<&mut Self>) {
        let shared = Arc::clone(&self.rust().shared);
        *shared.server.lock().unwrap() = self.server().to_string();
        let last = shared.last_shown();
        if let Some(menu) = last.value(MENU_SHOWN) {
            shared.menu.lock().unwrap().show_last(&menu);
        }
        let unread = shared.workbench.lock().unwrap().list.is_none();
        if let Some(list) = last.value(THREADS_SHOWN).filter(|_| unread) {
            shared.workbench.lock().unwrap().list = Some(list);
        }
        if let Some(shares) = last.value(SHARES_SHOWN).filter(|_| self.thread_shares().is_empty()) {
            self.as_mut().set_thread_shares(QString::from(shares.to_string().as_str()));
            shared.workbench.lock().unwrap().shares = shares;
        }
        if let Some(types) = last.value(TYPES_SHOWN).filter(|types| !types.is_null() && self.question_types().is_empty()) {
            self.as_mut().set_question_types(QString::from(types.to_string().as_str()));
            shared.workbench.lock().unwrap().types = types;
        }
        if let Some(clocks) = last.value(CLOCKS_SHOWN).filter(|_| self.question_clocks().is_empty()) {
            self.as_mut().set_question_clocks(QString::from(clocks.to_string().as_str()));
            shared.workbench.lock().unwrap().clocks = clocks;
        }
        if shared.log_only.load(Ordering::SeqCst) {
            return;
        }
        let threads = list_shown(&shared);
        if !threads.json.is_empty() {
            self.as_mut().show_threads(&threads);
        }
        let agents = last.value(AGENTS_SHOWN).map(|agents| agents.to_string()).unwrap_or_default();
        self.as_mut().set_agents(QString::from(agents.as_str()));
        let helpers = last.value(HELPERS_SHOWN).map(|helpers| json_or_empty(&helpers)).unwrap_or_default();
        self.as_mut().set_helpers(QString::from(helpers.as_str()));
        // The folder's chats, before the server says which folder it is: a click on one opens what is kept of it.
        if let Some(chats) = last.value(CHATS_SHOWN) {
            let part = |name: &str| QString::from(chats[name].as_str().unwrap_or_default());
            if self.folder().is_empty() && self.chats().is_empty() {
                self.as_mut().set_folder(part("folder"));
                self.as_mut().set_chat_list(part("sections"));
                self.as_mut().set_chats(part("chats"));
            }
        }
        if let Some(limits) = last.get(LIMITS_SHOWN) {
            self.as_mut().set_usage_limits(limits);
        }
        if let Some(secrets) = last.get(SECRETS_SHOWN) {
            self.as_mut().set_secrets(secrets);
        }
        if let Some(speech) = last.get(SPEECH_SHOWN) {
            self.as_mut().set_speech_settings(speech);
        }
        if let Some(machines) = last.get(MACHINES_SHOWN) {
            self.as_mut().set_machines(machines);
        }
    }

    fn stop_following(self: Pin<&mut Self>, panel: Panel) {
        let left = self.rust().chat_hub.lock().unwrap().stop(panel);
        if let (Some(stream), Some(connection)) = (left, self.rust().shared.connection()) {
            connection.unsubscribe(&stream);
        }
    }

    /// Follows a chat's status hub stream for `panel` (`chat_hub.rs`): its sections are read once, then come when they
    /// change.
    fn follow_chat(&self, panel: Panel, thread_id: String, connection: Arc<Connection>) {
        if !connection.has_capability("host.status") {
            return;
        }
        let stream = chat_status(&thread_id);
        let hub = Arc::clone(&self.rust().chat_hub);
        let (chats, mine) = (Arc::clone(&self.rust().chat_generation), self.rust().chat_generation.load(Ordering::SeqCst));
        let Some(Start { leave, turn }) = hub.lock().unwrap().follow(panel, &stream, mine) else { return };
        for stream in leave {
            connection.unsubscribe(&stream);
        }
        let Ok(mut events) = connection.subscribe(&stream, None) else {
            hub.lock().unwrap().ended(turn);
            return;
        };
        let (qt, last) = (self.qt_thread(), self.last_shown());
        runtime().spawn(async move {
            let show = |panel: Panel, shown: Value| {
                last.keep(&panel_shown(panel, &thread_id), &shown);
                let (shown, chats, thread_id) = (shown.to_string(), Arc::clone(&chats), thread_id.clone());
                let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                    let shown = QString::from(shown.as_str());
                    let open = chats.load(Ordering::SeqCst) == mine;
                    match panel {
                        Panel::Helpers => session.helpers_told(QString::from(thread_id.as_str()), shown),
                        Panel::Usage if open => session.set_chat_usage(shown),
                        Panel::Jobs if open => session.set_chat_jobs(shown),
                        _ => {}
                    }
                });
            };
            let wants = |panel: Panel| hub.lock().unwrap().wants(panel, &stream);
            let read = connection.call("A0.status", "read", json!({ "scope": format!("chat:{thread_id}") })).await;
            let mut seq = read.as_ref().ok().and_then(|read| read["seq"].as_u64()).unwrap_or(0);
            for panel in PANELS.into_iter().filter(|&panel| wants(panel)) {
                let shown = match panel.shows(read.as_ref().ok().and_then(|read| read["sections"].get(panel.name()))) {
                    Section::Is(shown) => shown,
                    Section::Stays => continue,
                    Section::Ask => match panel {
                        Panel::Usage => read_usage_now(&connection, &thread_id).await,
                        Panel::Jobs => read_jobs_now(&connection, &thread_id).await,
                        Panel::Helpers => continue,
                    },
                };
                show(panel, shown);
            }
            // Ends when the stream is let go (nobody wants it, another follow) or the link closes.
            while let Some(event) = events.recv().await {
                if event.seq <= seq {
                    continue;
                }
                seq = event.seq;
                let section = event.payload["section"].as_str();
                let panel = PANELS.into_iter().find(|panel| section == Some(panel.name()));
                if let Some(panel) = panel.filter(|&panel| wants(panel)) {
                    if let Section::Is(shown) = panel.shows(Some(&event.payload["value"])) {
                        show(panel, shown);
                    }
                }
            }
            hub.lock().unwrap().ended(turn);
        });
    }

    pub fn chat_file(&self) -> QString {
        let chat = self.rust().shared.chat.lock().unwrap();
        QString::from(chat.as_ref().and_then(|chat| chat.session_file.as_deref()).unwrap_or_default())
    }

    pub fn read_whole_chat(mut self: Pin<&mut Self>, file: &QString) {
        let file = file.to_string();
        if file.is_empty() {
            return;
        }
        let last = self.last_shown();
        let name = format!("whole {file}");
        if self.whole_chat().is_empty() {
            if let Some(shown) = last.get(&name) {
                self.as_mut().set_whole_chat(shown);
            }
        }
        self.chat_read(
            move |_, connection| async move {
                match connection.call("A0.stats", "chat", json!({ "file": file })).await {
                    Ok(answer) => {
                        let shown = json!({ "file": file, "chat": answer["chat"] });
                        last.keep(&name, &shown);
                        shown
                    }
                    Err(error) => json!({ "file": file, "problem": error.to_string() }),
                }
            },
            |session, shown| session.set_whole_chat(shown),
        );
    }

    pub fn read_usage_parts(mut self: Pin<&mut Self>) {
        let last = self.last_shown();
        if let (true, Some(thread_id)) = (self.usage_parts().is_empty(), self.rust().shared.chat_id()) {
            if let Some(shown) = last.get(&format!("parts {thread_id}")) {
                self.as_mut().set_usage_parts(shown);
            }
        }
        self.chat_read(
            |thread_id, connection| async move {
                let (shares, budgets) = tokio::join!(
                    connection.call("A0.chatSession", "usageShares", json!({})),
                    connection.call("A0.chatSession", "usageBudgets", json!({}))
                );
                match (shares, budgets) {
                    (Ok(shares), Ok(budgets)) => {
                        let budget = budgets["budgets"]
                            .as_array()
                            .and_then(|all| all.iter().find(|each| each["threadId"] == thread_id.as_str()))
                            .map_or(Value::Null, |each| each["percent"].clone());
                        let shown = json!({ "shares": shares, "budget": budget });
                        last.keep(&format!("parts {thread_id}"), &shown);
                        shown
                    }
                    (Err(error), _) => json!({ "problem": older_server(&error, "count each chat's part of the window") }),
                    (_, Err(error)) => json!({ "problem": older_server(&error, "keep a chat's budget") }),
                }
            },
            |session, shown| session.set_usage_parts(shown),
        );
    }

    pub fn set_usage_pause(mut self: Pin<&mut Self>, percent: i32) {
        // The same refusal twice is said twice.
        self.as_mut().set_usage_said(QString::default());
        self.chat_read(
            move |thread_id, connection| async move {
                let percent = if percent < 1 { Value::Null } else { json!(percent) };
                let asked = json!({ "threadId": thread_id, "percent": percent });
                match connection.call("A0.chatSession", "setUsagePause", asked).await {
                    Ok(_) => json!({ "what": "pause" }),
                    Err(error) => json!({ "what": "pause", "problem": format!("Not set: {error}") }),
                }
            },
            |session, shown| session.set_usage_said(shown),
        );
    }

    pub fn set_usage_budget(mut self: Pin<&mut Self>, percent: i32) {
        self.as_mut().set_usage_said(QString::default());
        self.chat_read(
            move |thread_id, connection| async move {
                let percent = if percent < 1 { Value::Null } else { json!(percent) };
                let asked = json!({ "threadId": thread_id, "percent": percent });
                match connection.call("A0.chatSession", "setUsageBudget", asked).await {
                    Ok(_) => json!({ "what": "budget", "budget": percent }),
                    Err(error) => {
                        json!({ "what": "budget", "problem": format!("Not set: {}", older_server(&error, "keep a chat's budget")) })
                    }
                }
            },
            |session, shown| session.set_usage_said(shown),
        );
    }

    pub fn pause_provider(self: Pin<&mut Self>, provider: &QString, paused: bool) {
        let provider = provider.to_string();
        let Some(connection) = self.rust().shared.connection.lock().unwrap().clone() else { return };
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let what = format!("provider:{provider}");
            let asked = json!({ "providerId": provider, "paused": paused });
            let said = match connection.call("A0.chatSession", "pauseProvider", asked).await {
                Ok(done) => json!({ "what": what, "paused": paused, "chats": done["chats"] }),
                Err(error) => json!({
                    "what": what,
                    "problem": format!("Not done: {}", older_server(&error, "pause a provider's chats")),
                }),
            };
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                session.set_usage_said(QString::from(said.to_string().as_str()));
            });
        });
    }

    pub fn set_link_colour(&self, colour: &QString) {
        crate::palette::ffi::set_link_colour(&colour.to_string());
    }

    pub fn highlight_code(&self, code: &QString, language: &QString) -> QString {
        match highlight::highlight(&code.to_string(), &language.to_string()) {
            Some(runs) => QString::from(files::runs_json(&runs).to_string().as_str()),
            None => QString::default(),
        }
    }

    /// Stars (or hides) a model, or takes it back: shown at once, saved on the server, undone when the server refuses.
    fn mark_model(mut self: Pin<&mut Self>, key: String, star: bool) {
        let shared = Arc::clone(&self.rust().shared);
        let Some(connection) = shared.connection() else { return };
        let (favorite, hidden, revision, shown) = {
            let mut data = shared.menu.lock().unwrap();
            let favorite = star.then(|| !data.preferences.favorites.contains(&key));
            let hidden = (!star).then(|| !data.preferences.hidden.contains(&key));
            let (favorites, hiddens) = apply_preference_change(&data.preferences, &key, favorite, hidden);
            let revision = data.preferences.revision.clone();
            data.preferences = Preferences { favorites, hidden: hiddens, revision: revision.clone() };
            (favorite, hidden, revision, menu_json(&data))
        };
        self.as_mut().set_model_menu(QString::from(shown.as_str()));
        let (qt, chats) = (self.qt_thread(), Arc::clone(&self.rust().chat_generation));
        let mine = chats.load(Ordering::SeqCst);
        runtime().spawn(async move {
            let saved = models::change_preference(&connection, &revision, &key, favorite, hidden).await;
            let failed = saved.as_ref().err().map(ToString::to_string);
            let now = match saved {
                Ok(saved) => Some(saved),
                Err(_) => models::read_preferences(&connection).await.ok(),
            };
            let text = {
                let mut data = shared.menu.lock().unwrap();
                if let Some(now) = now {
                    data.preferences = now;
                }
                menu_json(&data)
            };
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                session.set_model_menu(QString::from(text.as_str()));
            });
            if let Some(error) = failed {
                apply_chat(&qt, &chats, mine, vec![could_not_change(error)]);
            }
        });
    }

    pub fn read_thinking_levels(mut self: Pin<&mut Self>) {
        // The levels are the model's: those it had last show at once.
        let (last, name) = (self.last_shown(), format!("levels {}", self.model()));
        self.as_mut().set_levels(last.get(&name).unwrap_or_default());
        let Some(thread_id) = self.rust().shared.chat_id() else { return };
        let (qt, shared) = (self.qt_thread(), Arc::clone(&self.rust().shared));
        runtime().spawn(async move {
            let asked = json!({ "threadId": thread_id, "method": "get_available_thinking_levels", "params": {} });
            // A failed read is made again as the menu opens next; those it had last stand meanwhile.
            let Ok(answer) = ask(&shared, "A0.chatSession", "request", asked).await else { return };
            last.keep(&name, &answer["levels"]);
            let text = answer["levels"].to_string();
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                if session.chat_id().to_string() == thread_id {
                    session.set_levels(QString::from(text.as_str()));
                }
            });
        });
    }

    pub fn choose_thinking(mut self: Pin<&mut Self>, level: &QString) {
        let level = level.to_string();
        if self.rust().shared.chat_id().is_none() {
            return;
        }
        // Shown at once; omp's state says it again (or what it kept) once the change is in.
        self.as_mut().set_thinking(QString::from(level.as_str()));
        self.act_in_chat(could_not_change, move |connection, thread_id| async move {
            let set = models::set_thinking(&connection, &thread_id, &level).await;
            let now = models::chat_state(&connection, &thread_id).await;
            set.err().map(could_not_change).into_iter().chain(now.ok().map(|now| model_change(&now))).collect()
        });
    }

    pub fn read_commands(mut self: Pin<&mut Self>, ahead: bool) {
        let Some(thread_id) = self.rust().shared.chat_id() else { return };
        let (qt, shared, last) = (self.qt_thread(), Arc::clone(&self.rust().shared), self.last_shown());
        // omp's own and the folder's skills and prompts: those listed there last show at once.
        let name = format!("commands {}", shared.chat_folder());
        if let Some(shown) = last.get(&name) {
            if ahead {
                return;
            }
            self.as_mut().set_commands(shown);
        }
        runtime().spawn(async move {
            let asked = json!({ "threadId": thread_id, "method": "get_available_commands", "params": {} });
            // A failed read lists none, or the last ones, and is tried again the next time the menu opens.
            let answer = ask(&shared, "A0.chatSession", "request", asked).await.ok();
            if let Some(answer) = &answer {
                last.keep(&name, &answer["commands"]);
            }
            let text = answer.as_ref().map_or_else(|| "[]".to_owned(), |answer| answer["commands"].to_string());
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                if session.chat_id().to_string() == thread_id && (answer.is_some() || session.commands().to_string().is_empty()) {
                    session.set_commands(QString::from(text.as_str()));
                }
            });
        });
    }

    pub fn run_shell(self: Pin<&mut Self>, python: bool, input: &QString, excluded: bool) {
        let input = input.to_string();
        let shared = Arc::clone(&self.rust().shared);
        let Some(thread_id) = shared.chat_id() else { return };
        let qt = self.qt_thread();
        runtime().spawn(async move {
            let why = match link_for(&shared, &thread_id, ACT_WITHIN).await {
                Ok(connection) => {
                    if excluded {
                        tell_chat(&shared, &thread_id, Command::ExpectShell(input.clone()));
                    }
                    match models::run_shell(&connection, &thread_id, python, &input, excluded).await {
                        Ok(()) => return,
                        // omp may have it: what it printed stands in the chat once the link is back.
                        Err(CallError::Ended(_)) => {
                            "Not known to have run: the connection was lost before omp answered. It is back in the box.".to_owned()
                        }
                        Err(error) => format!("Not sent: {}. It is back in the box.", error.to_string().trim_end_matches('.')),
                    }
                }
                Err(_) => "Not sent: not connected. It is back in the box.".to_owned(),
            };
            let mark = if python { "$" } else { "!" };
            let typed = format!("{}{input}", if excluded { mark.repeat(2) } else { mark.to_owned() });
            let elsewhere = why.replace("the box", "its chat's box");
            let message = json!({ "text": typed, "images": [] });
            GivenBack { said: why, elsewhere, ..GivenBack::of(&shared, &thread_id, vec![message]) }.to_box(&qt);
        });
    }

    pub fn stop_shell(self: Pin<&mut Self>) {
        let failed = |why: String| ChatChange::Problem(format!("Not stopped: {why}"));
        self.act_in_chat(failed, move |connection, thread_id| async move {
            let done = models::request(&connection, &thread_id, "abort_bash", json!({})).await;
            done.err().map(|error| failed(error.to_string())).into_iter().collect()
        });
    }

    pub fn follow_agent(mut self: Pin<&mut Self>, session_file: &QString, running: bool) {
        let file = session_file.to_string();
        let (shared, chats) = self.handles();
        {
            let mut held = shared.agent_log.lock().unwrap();
            // What is read of it stays, with the older parts.
            if let Some(log) = held.as_ref().filter(|log| log.file == file) {
                if log.asks.send(LogAsk::Running(running)).is_ok() {
                    return;
                }
            }
            if let Some(previous) = held.take() {
                previous.task.abort();
            }
        }
        let mine = chats.fetch_add(1, Ordering::SeqCst) + 1;
        self.as_mut().rust_mut().rows = "[]".to_owned();
        self.as_mut().show_rows();
        self.as_mut().set_agent_log(QString::default());
        self.as_mut().set_has_older(false);
        self.as_mut().set_loading_older(false);
        self.as_mut().set_chat_problem(QString::default());
        if file.is_empty() {
            return;
        }
        let (asks, asked) = tokio::sync::mpsc::unbounded_channel();
        let following = follow_log(self.qt_thread(), Arc::clone(&shared), chats, mine, file.clone(), running, asked);
        let task = runtime().spawn(following).abort_handle();
        *shared.agent_log.lock().unwrap() = Some(AgentLog { file, task, asks });
    }

    pub fn read_brief(&self) {
        self.ask_log(LogAsk::Brief);
    }

    pub fn search_files(self: Pin<&mut Self>, query: &QString) {
        let query = query.to_string();
        let (qt, shared, last) = (self.qt_thread(), Arc::clone(&self.rust().shared), self.last_shown());
        let folder = shared.chat_folder();
        runtime().spawn(async move {
            let args = json!({ "folder": folder, "query": query, "limit": 30 });
            let found = match ask(&shared, "A1.fileSearch", "search", args).await {
                Ok(answer) => {
                    if query.is_empty() {
                        last.keep(&mention_files(&folder), &answer["results"]);
                    }
                    answer["results"].clone()
                }
                Err(_) => json!([]),
            };
            let text = json!({ "query": query, "found": found }).to_string();
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                session.set_found_files(QString::from(text.as_str()));
            });
        });
    }

    pub fn kept_files(&self) -> QString {
        let name = mention_files(&self.rust().shared.chat_folder());
        self.last_shown().get(&name).unwrap_or_else(|| QString::from("[]"))
    }

    pub fn ask_extensions(self: Pin<&mut Self>, asked: &QString) {
        let Ok(mut asked) = serde_json::from_str::<Value>(&asked.to_string()) else { return };
        let (qt, shared) = (self.qt_thread(), Arc::clone(&self.rust().shared));
        runtime().spawn(async move {
            // None before the chat has begun, and none from an older host: the menu then shows the files alone.
            let mut rows = json!([]);
            if let Some(thread_id) = shared.chat_id() {
                let request = json!({ "threadId": thread_id, "method": "extension_completions", "params": asked["asked"] });
                if let Ok(answer) = ask(&shared, "A0.chatSession", "request", request).await {
                    rows = answer["items"].clone();
                }
            }
            asked["rows"] = rows;
            let text = asked.to_string();
            let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
                session.extension_rows(QString::from(text.as_str()));
            });
        });
    }

    pub fn cycle_thinking(self: Pin<&mut Self>) {
        self.act_in_chat(could_not_change, move |connection, thread_id| async move {
            let cycled = models::cycle_thinking(&connection, &thread_id).await;
            let now = models::chat_state(&connection, &thread_id).await;
            cycled.err().map(could_not_change).into_iter().chain(now.ok().map(|now| model_change(&now))).collect()
        });
    }

    pub fn choose_role(self: Pin<&mut Self>, role: &QString) {
        let Ok(role) = serde_json::from_str::<Value>(&role.to_string()) else { return };
        self.act_in_chat(could_not_change, move |connection, thread_id| async move {
            if let Err(error) = models::use_role(&connection, &thread_id, &role).await {
                return vec![could_not_change(error)];
            }
            let (now, roles) =
                tokio::join!(models::chat_state(&connection, &thread_id), models::role_models(&connection, &thread_id));
            let mut changes = vec![roles_change(roles.ok().flatten())];
            if let Ok(now) = now {
                changes.push(model_change(&now));
            }
            changes
        });
    }

    pub fn set_plan_mode(mut self: Pin<&mut Self>, enabled: bool) {
        // It shows at the press; refused, as omp has it.
        let shown = self.plan().to_string();
        let mut plan = serde_json::from_str::<Value>(&shown).ok().filter(Value::is_object).unwrap_or_else(|| json!({}));
        plan["enabled"] = json!(enabled);
        self.as_mut().set_plan(QString::from(plan.to_string().as_str()));
        let press = self.rust().plan_presses.fetch_add(1, Ordering::SeqCst) + 1;
        let presses = Arc::clone(&self.rust().plan_presses);
        let failed = move |why: String| ChatChange::PlanRefused(shown, format!("Plan mode: {why}"));
        self.act_in_chat(failed.clone(), move |connection, thread_id| async move {
            match models::set_plan_mode(&connection, &thread_id, enabled).await {
                // Pressed again since: that one's answer says how it is.
                Ok(_) if presses.load(Ordering::SeqCst) != press => Vec::new(),
                Ok(status) => vec![plan_change(Some(status))],
                Err(error) => vec![failed(error.to_string())],
            }
        });
    }

    pub fn show_thread(self: Pin<&mut Self>, place: &QString, id: &QString) {
        let place = match place.to_string().as_str() {
            "dashboard" => Place::Dashboard,
            "round" => Place::Round,
            _ => Place::Panel,
        };
        let id = id.to_string();
        let shared = Arc::clone(&self.rust().shared);
        let connection = shared.connection();
        // A thread read ahead shows at once; one also current on this connection is not read again. One still on its way
        // to the server shows as it will be there.
        let fresh = {
            let mut workbench = shared.workbench.lock().unwrap();
            if let Some(connection) = &connection {
                workbench.on_connection(connection);
            }
            // One of a chat not read ahead (the dashboard's) as it was read last, before an earlier start too.
            if !id.is_empty() && !workbench.kept.contains_key(&id) {
                if let Some(last) = last_answer(&self.server().to_string(), threads::PORT, "read", &json!({ "id": id })) {
                    workbench.kept.insert(id.clone(), last);
                }
            }
            let kept = workbench.kept.get(&id).cloned();
            let fresh = workbench.fresh.contains(&id) && kept.as_ref().is_some_and(|read| workbench.as_listed(&id, read));
            workbench.open[place as usize] = OpenThread { id: id.clone(), thread: kept };
            fresh
        };
        let (qt, generation) = (self.qt_thread(), Arc::clone(&self.rust().generation));
        let mine = generation.load(Ordering::SeqCst);
        apply(&qt, &generation, mine, vec![Change::Thread(place, thread_shown(&shared, place))]);
        let Some(connection) = connection else { return };
        if !id.is_empty() && !fresh && !outbox::is_stand_in(&id) {
            runtime().spawn(async move { read_shown(&qt, &shared, &generation, mine, &connection, place).await });
        }
    }

    pub fn notify(self: Pin<&mut Self>, summary: &QString, body: &QString) {
        let (summary, body) = (summary.to_string(), body.to_string());
        runtime().spawn(async move {
            if let Err(error) = notify::notify(&summary, &body).await {
                eprintln!("omp-desktop: no notification ({error})");
            }
        });
    }

    pub fn clear_inbox(mut self: Pin<&mut Self>) {
        let shared = self.handles().0;
        if shared.inbox.lock().unwrap().clear() {
            let rows = shared.inbox.lock().unwrap().to_json().to_string();
            self.as_mut().set_inbox(QString::from(rows.as_str()));
        }
    }

    pub fn note_window_active(mut self: Pin<&mut Self>, active: bool) {
        let shared = self.handles().0;
        shared.window_active.store(active, Ordering::SeqCst);
        if active {
            self.as_mut().inbox_seen();
        }
    }

    pub fn note_file_over(self: Pin<&mut Self>, over: bool) {
        let shared = self.handles().0;
        shared.file_over.store(over, Ordering::SeqCst);
        if shared.window_active.load(Ordering::SeqCst) {
            self.inbox_seen();
        }
    }

    /// The chats in sight are seen: what they settled with leaves the inbox (a chat waiting for you stays until answered).
    fn inbox_seen(mut self: Pin<&mut Self>) {
        let shared = self.handles().0;
        if shared.hides_chat() {
            return;
        }
        let sight = shared.chat_id();
        let rows = {
            let mut inbox = shared.inbox.lock().unwrap();
            if sight.iter().filter(|chat| inbox.seen(chat)).count() == 0 {
                return;
            }
            inbox.to_json().to_string()
        };
        self.as_mut().set_inbox(QString::from(rows.as_str()));
    }

    pub fn access_call(self: Pin<&mut Self>, tag: &QString, op: &QString, args: &QString) {
        let (tag, op) = (tag.to_string(), op.to_string());
        let args: Value = serde_json::from_str(&args.to_string()).unwrap_or(Value::Null);
        let origin = Some(self.server().to_string()).filter(|origin| !origin.is_empty());
        let connection = self.rust().shared.connection();
        let (qt, generation) = (self.qt_thread(), Arc::clone(&self.rust().generation));
        let mine = generation.load(Ordering::SeqCst);
        runtime().spawn(async move {
            let change = match access_action(&op, args, origin, connection).await {
                Ok(answer) => Change::AccessAnswered(tag, answer.to_string()),
                Err(words) => Change::AccessFailed(tag, words),
            };
            apply(&qt, &generation, mine, vec![change]);
        });
    }

    pub fn access_tray_act(self: Pin<&mut Self>, op: &QString) {
        let op = op.to_string();
        std::thread::spawn(move || {
            let pid = std::process::id();
            let (request, failed) = match op.as_str() {
                "extend" => (json!({ "op": "extend", "pid": pid, "minutes": 60 }), "agent access was not extended"),
                "sudo" => (json!({ "op": "sudo", "pid": pid, "minutes": 30 }), "sudo was not allowed"),
                "off" => (json!({ "op": "off" }), "agent access could not be turned off"),
                _ => return,
            };
            if let Err(error) = access::ask(&request) {
                eprintln!("omp-desktop: {failed}: {error}");
            }
        });
    }

    pub fn update_app(self: Pin<&mut Self>) {
        let version = self.app_update().to_string();
        let (qt, generation) = (self.qt_thread(), Arc::clone(&self.rust().generation));
        let mine = generation.load(Ordering::SeqCst);
        if version.is_empty() {
            return;
        }
        apply(&qt, &generation, mine, vec![Change::UpdateProblem(String::new())]);
        runtime().spawn(async move {
            let folder = updates_folder(&version);
            let wanted = version.clone();
            let (progress_qt, progress_generation) = (qt.clone(), Arc::clone(&generation));
            let done = tokio::task::spawn_blocking(move || {
                update::install(&wanted, VERSION, &folder, &|received, total| {
                    let json = json!({ "received": received, "total": total }).to_string();
                    apply(&progress_qt, &progress_generation, mine, vec![Change::AppUpdateProgress(json)]);
                })
            })
            .await
            .map_err(|error| error.to_string())
            .and_then(|done| done);
            apply(&qt, &generation, mine, vec![Change::AppUpdateProgress(String::new())]);
            match done {
                Ok(()) => {
                    // The new app starts a moment after this one ends (a new process group, so it outlives this; the
                    // pause lets this one give up the socket a second launch would hand its line to).
                    use std::os::unix::process::CommandExt;
                    let _ = std::process::Command::new("sh")
                        .args(["-c", "sleep 2; exec omp-desktop"])
                        .process_group(0)
                        .spawn();
                    let _ = qt.on_window(|session: Pin<&mut qobject::Session>| session.quit_requested());
                }
                Err(why) => apply(
                    &qt,
                    &generation,
                    mine,
                    vec![Change::UpdateProblem(format!(
                        "The desktop app was not updated: {why}. By hand: {}",
                        update::by_hand(&version)
                    ))],
                ),
            }
        });
    }

    pub fn update_server(self: Pin<&mut Self>, version: &QString) {
        let version = version.to_string();
        let connection = self.rust().shared.connection();
        let (qt, generation) = (self.qt_thread(), Arc::clone(&self.rust().generation));
        let mine = generation.load(Ordering::SeqCst);
        let Some(connection) = connection else {
            return apply(&qt, &generation, mine, vec![Change::UpdateProblem("Not connected to the server.".into())]);
        };
        apply(&qt, &generation, mine, vec![Change::UpdateProblem(String::new())]);
        runtime().spawn(async move {
            match connection.call("A0.app", "updateApp", json!({ "version": version })).await {
                Ok(updates) => {
                    apply(&qt, &generation, mine, vec![Change::ServerUpdates(updates.to_string())]);
                    follow_server_update(qt, generation, mine, connection).await;
                }
                Err(why) => apply(
                    &qt,
                    &generation,
                    mine,
                    vec![Change::UpdateProblem(format!("omp-app {version} was not installed: {why}"))],
                ),
            }
        });
    }

    pub fn machines_call(self: Pin<&mut Self>, tag: &QString, method: &QString, args: &QString) {
        let (tag, method) = (tag.to_string(), method.to_string());
        let args: Value = serde_json::from_str(&args.to_string()).unwrap_or(json!({}));
        let connection = self.rust().shared.connection();
        let (qt, generation) = (self.qt_thread(), Arc::clone(&self.rust().generation));
        let mine = generation.load(Ordering::SeqCst);
        let Some(connection) = connection else {
            return apply(&qt, &generation, mine, vec![Change::AccessFailed(tag, "Not connected to the server.".into())]);
        };
        runtime().spawn(async move {
            let change = match connection.call(ACCESS_PORT, &method, args).await {
                Ok(answer) => Change::AccessAnswered(tag, answer.to_string()),
                Err(error) => Change::AccessFailed(tag, error.to_string()),
            };
            apply(&qt, &generation, mine, vec![change]);
        });
    }

    pub fn need_all_threads(self: Pin<&mut Self>) {
        let shared = Arc::clone(&self.rust().shared);
        {
            let mut workbench = shared.workbench.lock().unwrap();
            if workbench.all {
                return;
            }
            workbench.all = true;
        }
        let (qt, generation) = (self.qt_thread(), Arc::clone(&self.rust().generation));
        let mine = generation.load(Ordering::SeqCst);
        let Some(connection) = shared.connection() else { return };
        runtime().spawn(async move { read_list(&qt, &shared, &generation, mine, &connection).await });
    }

    pub fn post(self: Pin<&mut Self>, method: &QString, args: &QString) -> QString {
        let Ok(args) = serde_json::from_str::<Value>(&args.to_string()) else { return QString::default() };
        let shared = Arc::clone(&self.rust().shared);
        let (qt, generation) = (self.qt_thread(), Arc::clone(&self.rust().generation));
        let mine = generation.load(Ordering::SeqCst);
        let (server, send_id, at) = (self.server().to_string(), follow::new_send_id(), now().max(0) as u64);
        let post = shared.outbox.lock().unwrap().add(&server, &method.to_string(), args, send_id, at);
        pictures_ahead(&server).claim(post.images());
        let id = QString::from(post.id.as_str());
        show_posts(&qt, &shared, &generation, mine);
        in_order(&server, lane_of(&post), send_post(qt, Arc::clone(&shared), generation, mine, post));
        id
    }

    pub fn threads_call(self: Pin<&mut Self>, tag: &QString, method: &QString, args: &QString) {
        let (tag, method) = (tag.to_string(), method.to_string());
        let shared = Arc::clone(&self.rust().shared);
        let (qt, generation) = (self.qt_thread(), Arc::clone(&self.rust().generation));
        let mine = generation.load(Ordering::SeqCst);
        let Ok(args) = serde_json::from_str::<Value>(&args.to_string()) else {
            return apply(&qt, &generation, mine, vec![Change::ThreadsFailed(tag, "The request was not JSON.".into())]);
        };
        // A picture sent from here shows from here, on its way and after.
        if method == "image" {
            let name = args["name"].as_str().unwrap_or_default();
            let own = PLACES.iter().find_map(|&place| {
                let shown = serde_json::from_str::<Value>(&thread_shown(&shared, place)).ok()?;
                shared.outbox.lock().unwrap().picture(&shown, name)
            });
            if let Some(picture) = own {
                return apply(&qt, &generation, mine, vec![Change::ThreadsAnswered(tag, picture.to_string())]);
            }
        }
        // The person's own change to a thread shows at the press.
        if let Some(edit) = threads::edit_of(&method, &args, now() as u64) {
            let on = args["id"].as_str().unwrap_or_default().to_owned();
            let turn = shared.thread_presses.lock().unwrap().press(&on, edit, &on);
            show_posts(&qt, &shared, &generation, mine);
            runtime().spawn(async move {
                let sending = async {
                    let summary = ask(&shared, threads::PORT, &method, args.clone()).await.map_err(|error| error.to_string())?;
                    // The server's word on these comes on its own (`thread-shares`, `question-types`,
                    // `question-clocks`), maybe later than its answer.
                    match method.as_str() {
                        "share" => threads::share(&mut shared.workbench.lock().unwrap().shares, &args),
                        "setQuestionType" => threads::set_type(&mut shared.workbench.lock().unwrap().types, &args),
                        "stopQuestionClock" => threads::stop_clock(&mut shared.workbench.lock().unwrap().clocks, &args),
                        _ => {}
                    }
                    if let Some(connection) = shared.connection() {
                        let news = json!({ "id": summary["id"], "at": summary["updatedAt"], "summary": summary });
                        take_change(&qt, &shared, &generation, mine, &connection, &news).await;
                    }
                    Ok(summary)
                };
                let said = |answer: Result<Value, String>| {
                    let change = match answer {
                        Ok(summary) => Change::ThreadsAnswered(tag, summary.to_string()),
                        Err(why) => Change::ThreadsFailed(tag, why),
                    };
                    apply(&qt, &generation, mine, vec![change]);
                    std::future::ready(())
                };
                pressed::send(&shared.thread_presses, turn, sending, said, || show_posts(&qt, &shared, &generation, mine)).await;
            });
            return;
        }
        runtime().spawn(async move {
            // A post (a thread opened, a message or an answer in one) goes until the server has it, and is timed; the rest
            // wait for a link and go again when that is lost, as far as they may (`ask`).
            let answered = if matches!(method.as_str(), "open" | "message" | "answer") {
                post_once(&shared, &method, args, None, None).await
            } else {
                match ask(&shared, threads::PORT, &method, args).await {
                    Ok(result) => shared.connection().map(|connection| (result, connection)).ok_or_else(|| "Not connected to the server.".to_owned()),
                    Err(error) => Err(error.to_string()),
                }
            };
            match answered {
                Ok((result, connection)) => {
                    // A thread's summary back (most calls): the list and the thread shown take it at once, as the
                    // `changed` every device hears would.
                    if result["id"].is_string() && result["entries"].is_u64() {
                        let change = json!({ "id": result["id"], "at": result["updatedAt"], "summary": result });
                        take_change(&qt, &shared, &generation, mine, &connection, &change).await;
                    }
                    apply(&qt, &generation, mine, vec![Change::ThreadsAnswered(tag, result.to_string())]);
                }
                Err(error) => apply(&qt, &generation, mine, vec![Change::ThreadsFailed(tag, error)]),
            }
        });
    }

    pub fn search_by_meaning(self: Pin<&mut Self>, query: &QString) {
        let query = query.to_string().trim().to_owned();
        let shared = Arc::clone(&self.rust().shared);
        let (qt, generation) = (self.qt_thread(), Arc::clone(&self.rust().generation));
        let mine = generation.load(Ordering::SeqCst);
        if query.is_empty() {
            return apply(&qt, &generation, mine, vec![Change::Meaning(String::new())]);
        }
        let Some(connection) = shared.connection() else { return };
        apply(&qt, &generation, mine, vec![Change::Meaning(json!({ "query": query, "kind": "searching" }).to_string())]);
        runtime().spawn(async move {
            let found = async {
                let state = connection.call("A0.chatSearch", "state", json!({})).await?;
                if state["settings"]["enabled"] != json!(true) {
                    return Ok(json!({ "query": query, "kind": "off" }));
                }
                let words: String = query.chars().take(1000).collect();
                let result = connection.call("A0.chatSearch", "search", json!({ "query": words, "limit": 20 })).await?;
                Ok::<Value, omp_core::client::CallError>(json!({ "query": query, "kind": "found", "matches": result["matches"] }))
            }
            .await
            .unwrap_or_else(|error| json!({ "query": query, "kind": "failed", "message": error.to_string() }));
            apply(&qt, &generation, mine, vec![Change::Meaning(found.to_string())]);
        });
    }

    // Folder menu.
    pub fn choose_folder(mut self: Pin<&mut Self>, folder: &QString) {
        let folder = folder.to_string();
        if let Some(path) = kept::state_file(kept::FOLDER) {
            kept::keep_folder(&path, Some(&folder));
        }
        self.as_mut().set_folder_notice(QString::default());
        if self.folder().to_string() != folder {
            self.rust().shared.folder.send_replace(folder.clone());
            self.show_folder(&folder);
        }
    }

    /// Another folder shows the chats it listed last, until the server's list of it comes.
    fn show_folder(mut self: Pin<&mut Self>, folder: &str) {
        if self.folder().to_string() != folder {
            let last = self.last_shown().value(&chats_of(folder)).unwrap_or(Value::Null);
            self.as_mut().set_folder(QString::from(folder));
            self.as_mut().set_chat_list(QString::from(last["sections"].as_str().unwrap_or("[]")));
            self.as_mut().set_chats(QString::from(last["chats"].as_str().unwrap_or_default()));
        }
    }
    /// The browser's status is followed (`browserChanged`) while anyone in the window (`who`) shows it.
    pub fn follow_browser(mut self: Pin<&mut Self>, who: &QString, on: bool) {
        let who = who.to_string();
        let followers = &mut self.as_mut().rust_mut().browser_followers;
        if on { followers.insert(who); } else { followers.remove(&who); }
        let shown = !followers.is_empty();
        if shown && !on { return; }
        let generation = Arc::clone(&self.rust().browser_changed_generation);
        let mine = generation.fetch_add(1, Ordering::SeqCst) + 1;
        let Some(connection) = self.rust().shared.connection() else { return };
        if !shown {
            connection.unsubscribe("A0.browser/changed");
            return;
        }
        let Ok(mut events) = connection.subscribe("A0.browser/changed", None) else { return };
        let qt = self.qt_thread();
        runtime().spawn(async move {
            while events.recv().await.is_some() {
                if generation.load(Ordering::SeqCst) != mine { break; }
                let _ = qt.on_window(|mut session: Pin<&mut qobject::Session>| session.as_mut().browser_changed());
            }
        });
    }

    pub fn watch_browser_tab(mut self: Pin<&mut Self>, id: &QString) {
        let id = id.to_string();
        if id.is_empty() { return; }
        let Some(connection) = self.rust().shared.connection() else { return };
        let previous = self.rust().browser_tab.lock().unwrap().replace(id.clone());
        if previous.as_deref() == Some(id.as_str()) { return; }
        let generation = Arc::clone(&self.rust().browser_frame_generation);
        let mine = generation.fetch_add(1, Ordering::SeqCst) + 1;
        let stream = format!("A0.browser/frame/{id}");
        if let Some(previous) = previous {
            connection.unsubscribe(&format!("A0.browser/frame/{previous}"));
        }
        self.as_mut().set_browser_frame(QString::default());
        let Ok(mut events) = connection.subscribe(&stream, None) else { return };
        let qt = self.qt_thread();
        runtime().spawn(async move {
            while let Some(event) = events.recv().await {
                if generation.load(Ordering::SeqCst) != mine { break; }
                let Some(encoded) = event.payload["data"].as_str().map(str::to_owned) else { continue };
                let source = format!("data:image/jpeg;base64,{encoded}");
                let current = Arc::clone(&generation);
                let _ = qt.on_window(move |mut session: Pin<&mut qobject::Session>| {
                    if current.load(Ordering::SeqCst) == mine {
                        session.as_mut().set_browser_frame(QString::from(source.as_str()));
                    }
                });
            }
        });
    }

    pub fn unwatch_browser_tab(self: Pin<&mut Self>) {
        self.rust().browser_frame_generation.fetch_add(1, Ordering::SeqCst);
        if let Some(previous) = self.rust().browser_tab.lock().unwrap().take() {
            if let Some(connection) = self.rust().shared.connection() {
                connection.unsubscribe(&format!("A0.browser/frame/{previous}"));
            }
        }
        self.set_browser_frame(QString::default());
    }
}

/// The devices port: the paired devices and the requests to pair (`packages/contracts/src/ports/A0/devices.ts`).
const DEVICES_PORT: &str = "A0.devices";

/// The requests of a devices overview or list, as JSON for the window.
fn requests_json(list: &Value) -> String {
    match &list["requests"] {
        Value::Array(requests) => Value::Array(requests.clone()).to_string(),
        _ => "[]".to_owned(),
    }
}

/// The port listing the computers agents may reach through this server, and what ran on them.
const ACCESS_PORT: &str = "A0.deviceAccess";

/// The port keeping the look every device shares.
const LOOK_PORT: &str = "A1.appLookStore";
const USAGE_LIMITS: &str = "A1.usageLimitStore";
/// The names what follows the server is kept under (`LastShown`).
const LIMITS_SHOWN: &str = "limits";
const SECRETS_SHOWN: &str = "secrets";
const SPEECH_SHOWN: &str = "speech";
const MACHINES_SHOWN: &str = "computers";
const THREADS_SHOWN: &str = "threads";
const SHARES_SHOWN: &str = "thread shares";
const TYPES_SHOWN: &str = "question types";
const CLOCKS_SHOWN: &str = "question clocks";
const AGENTS_SHOWN: &str = "agents";
const HELPERS_SHOWN: &str = "chats with helpers";
/// The chats of the folder shown last, for a start; and each folder's, for when it is chosen again.
const CHATS_SHOWN: &str = "chats";
/// The folder the server started in, as it said last.
const LAUNCH_FOLDER: &str = "launch folder";
fn chats_of(folder: &str) -> String {
    format!("chats {folder}")
}
const MENU_SHOWN: &str = "models";
/// omp's saved secrets: their names and placeholders, a value only on request.
const SECRETS: &str = "A1.secretStore";
/// The services listening on the server's machine and the pages shared from it.
const SHARES: &str = "A0.shares";

/// A call's failure as the Files panel tells it: its code (`conflict`, `not_found`) and its words.
fn failure_of(error: CallError) -> (String, String) {
    match error {
        CallError::App(error) => (error.code, error.message),
        other => (String::new(), other.to_string()),
    }
}

/// The services and shares as the Ports panel reads them: `{list}`, or `{problem: {code, message}}` for its words.
async fn list_shares(connection: &Connection) -> String {
    shares_shown(connection.call(SHARES, "list", json!({})).await).to_string()
}

fn shares_shown(listed: Result<Value, CallError>) -> Value {
    match listed {
        Ok(list) => json!({ "list": list }),
        Err(CallError::App(error)) => json!({ "problem": { "code": error.code, "message": error.message } }),
        Err(other) => json!({ "problem": { "code": "", "message": other.to_string() } }),
    }
}

/// Share or Stop sharing: what it came to in `sharesSaid`, and the shares read again once it is done.
async fn share_act(connection: Arc<Connection>, qt: Qt, method: &'static str, asked: Value, done: String) {
    let (said, list) = match connection.call(SHARES, method, asked).await {
        Ok(_) => (json!({ "text": done, "failed": false }), Some(list_shares(&connection).await)),
        Err(error) => (json!({ "text": error.to_string(), "failed": true }), None),
    };
    let said = said.to_string();
    let _ = qt.on_window(move |mut session: Pin<&mut qobject::Session>| {
        session.as_mut().set_shares_said(QString::from(said.as_str()));
        if let Some(list) = list {
            session.as_mut().set_shares(QString::from(list.as_str()));
        }
    });
}

/// The folder whose file changes the Files panel follows.
struct FilesFollow {
    folder: String,
    stream: String,
    task: tokio::task::AbortHandle,
    connection: Arc<Connection>,
    /// The paths the server was told to watch.
    paths: Vec<String>,
}

/// What of the disk is to be followed: the Files panel's folder and paths while it shows (`""` for none), and the
/// viewer's file wherever it was opened from. The server keeps one set of paths for a connection, so both go as one
/// (the web's `watchHub.ts`); a file of another folder than the panel's waits until the panel is put away.
#[derive(Default)]
struct FilesWatch {
    folder: String,
    paths: Vec<String>,
    viewed: Option<(String, String)>,
    following: Option<FilesFollow>,
}

/// The server's `MAX_WATCHED_PATHS`.
const MOST_WATCHED: usize = 64;

impl FilesWatch {
    /// The folder and the paths of it to follow, the viewer's file first.
    fn wanted(&self) -> Option<(String, Vec<String>)> {
        let viewed = self.viewed.as_ref().filter(|(folder, _)| self.folder.is_empty() || *folder == self.folder);
        let folder = if self.folder.is_empty() { &viewed?.0 } else { &self.folder };
        let mut paths: Vec<String> = Vec::new();
        for path in viewed.map(|(_, path)| path).into_iter().chain(&self.paths) {
            if !paths.contains(path) {
                paths.push(path.clone());
            }
        }
        paths.truncate(MOST_WATCHED);
        Some((folder.clone(), paths))
    }
}

/// The Settings page's scope: its settings in force, the stream of their changes, and the task following it.
struct ConfigFollow {
    view: Arc<Mutex<ConfigView>>,
    stream: String,
    task: tokio::task::AbortHandle,
}

/// Reads the scope's settings into the page; a read that fails says why there.
async fn read_config(qt: &Qt, view: &Mutex<ConfigView>, shared: &Shared, server: &str) {
    let asked = json!({ "folder": view.lock().unwrap().folder.clone() });
    let listed = ask_keeping(shared, server, config::CONFIG_STORE, "list", asked).await;
    match listed {
        Ok(listed) => view.lock().unwrap().listed(&listed),
        Err(error) => view.lock().unwrap().failed(&format!("The settings could not be read: {error}")),
    }
    show_config(qt, view);
}

/// The settings as they are now are what the page shows first when it opens again. With only what was read kept, a switch
/// changed since stood the old way until the server had answered.
fn keep_config(view: &Mutex<ConfigView>, server: &str) {
    let (asked, answer) = {
        let view = view.lock().unwrap();
        (json!({ "folder": view.folder }), view.answer())
    };
    if let Some(question) = answers::question(server, config::CONFIG_STORE, "list", &asked) {
        ANSWERS.keep(&question, &answer.to_string());
    }
}

fn show_config(qt: &Qt, view: &Mutex<ConfigView>) {
    let shown = view.lock().unwrap().json().to_string();
    let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.set_config(QString::from(shown.as_str())));
}

/// Changes that come together (three services started at once) have the shares read once.
const LOOK_AFTER: Duration = Duration::from_millis(300);

/// The services that chats start, shared by themselves (`sharedForChat`): this window's chat shows its own. As the shares
/// change (`changed`) they are read again, while the Ports panel shows them or the chat has a service that may have stopped.
async fn follow_shares(qt: Qt, shared: Arc<Shared>, generation: Arc<AtomicU64>, mine: u64, connection: Arc<Connection>) {
    let streams = ["changed", "sharedForChat"].map(|event| format!("{SHARES}/{event}"));
    let [Ok(mut changes), Ok(mut started)] = [0, 1].map(|at| connection.subscribe(&streams[at], None)) else { return };
    let wanted = || shared.shares_shown.load(Ordering::SeqCst) || !shared.services.lock().unwrap().is_empty();
    // One may have stopped while there was no link.
    let mut look = wanted().then(tokio::time::Instant::now);
    loop {
        tokio::select! {
            change = changes.recv() => {
                if change.is_none() || generation.load(Ordering::SeqCst) != mine {
                    break;
                }
                look = Some(tokio::time::Instant::now() + LOOK_AFTER);
            }
            event = started.recv() => {
                let Some(event) = event.filter(|_| generation.load(Ordering::SeqCst) == mine) else { break };
                let said = event.payload;
                let chat = shared.chat_id().filter(|chat| said["threadId"] == chat.as_str());
                if chat.is_some_and(|chat| shared.services.lock().unwrap().started(&chat, &said)) {
                    show_services(&shared);
                }
            }
            () = tokio::time::sleep_until(look.unwrap_or_else(tokio::time::Instant::now)), if look.is_some() => {
                look = None;
                if !wanted() {
                    continue;
                }
                let listed = connection.call(SHARES, "list", json!({})).await;
                if let Some(shares) = listed.as_ref().ok().and_then(|listed| listed["shares"].as_array()) {
                    keep_services(&shared, |id| shares.iter().any(|share| share["id"] == id));
                }
                if shared.shares_shown.load(Ordering::SeqCst) {
                    let list = shares_shown(listed).to_string();
                    let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.set_shares(QString::from(list.as_str())));
                }
            }
        }
    }
    for stream in &streams {
        connection.unsubscribe(stream);
    }
}

/// The chat's services whose share is over leave its row.
fn keep_services(shared: &Shared, runs: impl Fn(&str) -> bool) {
    if shared.services.lock().unwrap().keep(runs) {
        show_services(shared);
    }
}

fn show_services(shared: &Shared) {
    if let Some(chat) = shared.chat.lock().unwrap().as_ref() {
        let _ = chat.commands.send(Command::Services);
    }
}

/// What waits on the dashboard (the web's `useDashboardWaiting`): told once on connecting, then at each change of omp's
/// questions, of the to-do list or of the tasks; the page reads them and counts. A server without one of them is followed
/// for the others.
async fn follow_waiting(qt: Qt, generation: Arc<AtomicU64>, mine: u64, connection: Arc<Connection>) {
    const STREAMS: [&str; 3] = ["A0.questions/changed", "A0.todos/changed", "A0.tasks/changed"];
    let tell = |qt: &Qt| {
        let _ = qt.on_window(|session: Pin<&mut qobject::Session>| session.waiting_changed());
    };
    tell(&qt);
    let [Ok(mut questions), Ok(mut todos), Ok(mut tasks)] = STREAMS.map(|stream| connection.subscribe(stream, None)) else {
        return;
    };
    loop {
        let more = tokio::select! {
            event = questions.recv() => event.is_some(),
            event = todos.recv() => event.is_some(),
            event = tasks.recv() => event.is_some(),
        };
        if !more || generation.load(Ordering::SeqCst) != mine {
            break;
        }
        tell(&qt);
    }
    for stream in STREAMS {
        connection.unsubscribe(stream);
    }
}

/// What a page reads again when it changed: the server's capability, its stream, and the signal.
type Told = (&'static str, &'static str, fn(Pin<&mut qobject::Session>));
const PAGES_TOLD: [Told; 3] = [
    ("host.watches", "A0.watches/changed", |session| session.watches_changed()),
    ("host.your-yes", "A0.yourYes/changed", |session| session.your_yes_changed()),
    ("host.broadcasts", "A0.broadcasts/changed", |session| session.broadcasts_changed()),
];

/// Tells the window at each event of `stream`, and at once: what it reads may have changed while the link was away.
async fn follow_told(
    qt: Qt, generation: Arc<AtomicU64>, mine: u64, connection: Arc<Connection>,
    capability: &'static str, stream: &'static str, told: fn(Pin<&mut qobject::Session>),
) {
    if !connection.has_capability(capability) {
        return;
    }
    let Ok(mut events) = connection.subscribe(stream, None) else { return };
    let tell = || {
        let _ = qt.on_window(move |session| told(session));
    };
    tell();
    while events.recv().await.is_some() {
        if generation.load(Ordering::SeqCst) != mine {
            break;
        }
        tell();
    }
    connection.unsubscribe(stream);
}

/// Which agent changed, for the page that shows it: any may have while the link was away.
async fn follow_agents(qt: Qt, generation: Arc<AtomicU64>, mine: u64, connection: Arc<Connection>) {
    if !connection.has_capability(HAS_AGENTS) {
        return;
    }
    let stream = format!("{AGENTS_PORT}/changed");
    let Ok(mut events) = connection.subscribe(&stream, None) else { return };
    let tell = |id: String| {
        let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.agent_changed(QString::from(id.as_str())));
    };
    tell(String::new());
    while let Some(event) = events.recv().await {
        if generation.load(Ordering::SeqCst) != mine {
            break;
        }
        tell(event.payload["agent"].as_str().unwrap_or_default().to_owned());
    }
    connection.unsubscribe(&stream);
}

/// A failure from a server older than the call, in words a person acts on (the web's `olderServer`); else its own words.
fn older_server(error: &CallError, cannot: &str) -> String {
    match error {
        CallError::App(error) if error.code == "invalid_args" && !error.details.contains_key("omp") => {
            format!("This app server cannot {cannot} yet; it needs an update.")
        }
        other => other.to_string(),
    }
}

/// The side questions as the Questions panel reads them, with why the last read or stop failed.
fn btw_view(btw: &omp_core::btw::Btw, problem: &Option<String>) -> String {
    let mut view = btw.view();
    view["problem"] = json!(problem);
    view.to_string()
}

/// The accounts' usage limits as omp reports them (`A1.usageLimitStore`): read once, then each reading the server makes
/// (`changed`, every 5 minutes, every minute near a limit). The Usage panel shows them, and a fresh reading moves a
/// chat's part of its window on.
async fn follow_usage_limits(
    qt: Qt,
    generation: Arc<AtomicU64>,
    mine: u64,
    connection: Arc<Connection>,
    last: LastShown,
) {
    let stream = format!("{USAGE_LIMITS}/changed");
    let Ok(mut events) = connection.subscribe(&stream, None) else { return };
    let shown = match connection.call(USAGE_LIMITS, "read", json!({})).await {
        Ok(result) => json!({ "result": result }),
        Err(error) => json!({ "problem": format!("Could not read your accounts' usage: {error}") }),
    };
    last.keep(LIMITS_SHOWN, &shown);
    apply(&qt, &generation, mine, vec![Change::UsageLimits(shown.to_string())]);
    while let Some(event) = events.recv().await {
        if generation.load(Ordering::SeqCst) != mine {
            break;
        }
        let shown = json!({ "result": event.payload });
        last.keep(LIMITS_SHOWN, &shown);
        apply(&qt, &generation, mine, vec![Change::UsageLimits(shown.to_string())]);
    }
    connection.unsubscribe(&stream);
}

/// omp's saved secrets (`A1.secretStore`): read once, then each change from anywhere (Settings, a chat's command, the
/// file by hand), as the web's `useSecrets`. Settings → Providers lists them.
async fn follow_secrets(
    qt: Qt,
    generation: Arc<AtomicU64>,
    mine: u64,
    connection: Arc<Connection>,
    last: LastShown,
) {
    let stream = format!("{SECRETS}/changed");
    let Ok(mut events) = connection.subscribe(&stream, None) else { return };
    let shown = match connection.call(SECRETS, "list", json!({})).await {
        Ok(list) => json!({ "result": list }),
        Err(error) => json!({ "problem": format!("omp's secrets could not be read: {error}") }),
    };
    last.keep(SECRETS_SHOWN, &shown);
    apply(&qt, &generation, mine, vec![Change::Secrets(shown.to_string())]);
    while let Some(event) = events.recv().await {
        if generation.load(Ordering::SeqCst) != mine {
            break;
        }
        let shown = json!({ "result": event.payload["list"] });
        last.keep(SECRETS_SHOWN, &shown);
        apply(&qt, &generation, mine, vec![Change::Secrets(shown.to_string())]);
    }
    connection.unsubscribe(&stream);
}

/// Voice input's settings: read once, then each change from anywhere (this app's Settings, the web's, another device),
/// as the web's `useVoiceSettings`. The message box's mic shows from them: read only when the box was made, turning
/// voice input on left an open chat without it (live test, 2026-12-10).
async fn follow_speech_settings(
    qt: Qt,
    generation: Arc<AtomicU64>,
    mine: u64,
    connection: Arc<Connection>,
    last: LastShown,
) {
    const SPEECH: &str = "A1.speechToText";
    let stream = format!("{SPEECH}/settingsChanged");
    let Ok(mut events) = connection.subscribe(&stream, None) else { return };
    if let Ok(read) = connection.call(SPEECH, "settings", json!({})).await {
        last.keep(SPEECH_SHOWN, &read);
        apply(&qt, &generation, mine, vec![Change::SpeechSettings(read.to_string())]);
    }
    while let Some(event) = events.recv().await {
        if generation.load(Ordering::SeqCst) != mine {
            break;
        }
        apply(&qt, &generation, mine, vec![Change::SpeechSettings(event.payload.to_string())]);
    }
    connection.unsubscribe(&stream);
}

/// The look every device shares over one connection: read, then kept current by `changed`; none on an older server.
async fn follow_look(qt: Qt, shared: Arc<Shared>, generation: Arc<AtomicU64>, mine: u64, connection: Arc<Connection>) {
    // This computer's own look, when it keeps one, shows from the start; every device's is followed all the same.
    let kept = omp_core::kept::state_file(omp_core::kept::LOOK);
    let scope = kept.as_deref().map_or("global", omp_core::kept::look_scope);
    apply(&qt, &generation, mine, vec![Change::LookScope(scope)]);
    if let Some(own) = kept.as_deref().filter(|_| scope == "device").and_then(omp_core::kept::device_look) {
        show_look(&qt, &shared, &generation, mine, &own);
    }
    let stream = format!("{LOOK_PORT}/changed");
    let Ok(mut events) = connection.subscribe(&stream, None) else { return };
    if let Ok(read) = connection.call(LOOK_PORT, "read", json!({})).await {
        server_look_came(&qt, &shared, &generation, mine, &read);
    }
    // One changed here while there was no link.
    runtime().spawn(send_look(qt.clone(), Arc::clone(&shared)));
    while let Some(event) = events.recv().await {
        if generation.load(Ordering::SeqCst) != mine {
            break;
        }
        server_look_came(&qt, &shared, &generation, mine, &event.payload);
    }
    connection.unsubscribe(&stream);
}

/// Sends the look changed here to the server, for every device. Without a link, or when it was lost on the way, the look
/// waits for the next one; one the server refuses goes, and the server's own shows again.
async fn send_look(qt: Qt, shared: Arc<Shared>) {
    let _one = shared.look_sending.lock().await;
    let (Some(look), Some(connection)) = (shared.unsent_look.lock().unwrap().clone(), shared.connection()) else { return };
    let revision = shared.server_look.lock().unwrap().1.clone();
    // Not read yet, just after the start: `follow_look` sends it once it has the server's.
    if revision.is_null() {
        return;
    }
    let mut written = connection.call(LOOK_PORT, "set", json!({ "look": look, "expectedRevision": revision })).await;
    // Another device changed the look since it was read: read it again and write once more, as the web does.
    if matches!(&written, Err(CallError::App(error)) if error.code == "conflict") {
        written = match connection.call(LOOK_PORT, "read", json!({})).await {
            Ok(read) => connection.call(LOOK_PORT, "set", json!({ "look": look, "expectedRevision": read["revision"] })).await,
            Err(error) => Err(error),
        };
    }
    let problem = match written {
        Ok(answer) => {
            *shared.server_look.lock().unwrap() = (answer["look"].clone(), answer["revision"].clone());
            String::new()
        }
        Err(CallError::App(error)) => format!("The look was not saved: {}", error.message),
        Err(_) => return,
    };
    // Changed again meanwhile: that one is still to go, and shows.
    if shared.unsent_look.lock().unwrap().take_if(|unsent| *unsent == look).is_none() {
        return;
    }
    let _ = qt.on_window(move |mut session: Pin<&mut qobject::Session>| {
        // The server's own after a refusal; and what was saved, over an older look that was still on its way here.
        // Not over one chosen since, while this waited for the window.
        let newer = session.rust().shared.unsent_look.lock().unwrap().is_some();
        if !newer && session.look_scope().to_string() != "device" {
            let kept = session.rust().shared.server_look.lock().unwrap().0.clone();
            if kept.is_object() && serde_json::from_str(&session.look().to_string()).ok().as_ref() != Some(&kept) {
                session.as_mut().show_look_here(&kept);
            }
        }
        session.look_said(QString::from(problem.as_str()));
    });
}

/// Every device's look read or changed (`{look, revision}`): kept for a change from here, and shown unless this
/// computer shows its own, or one changed here is still on its way.
fn server_look_came(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64, read: &Value) {
    *shared.server_look.lock().unwrap() = (read["look"].clone(), read["revision"].clone());
    let own = omp_core::kept::state_file(omp_core::kept::LOOK).is_some_and(|path| omp_core::kept::look_scope(&path) == "device");
    if !own && shared.unsent_look.lock().unwrap().is_none() {
        show_look(qt, shared, generation, mine, &read["look"]);
    }
}

/// The look shown now, for the next start's first frame.
fn keep_shown_look(look: &Value) {
    if let (true, Some(path)) = (look.is_object(), omp_core::kept::state_file(omp_core::kept::LOOK)) {
        omp_core::kept::keep_shown_look(&path, look);
    }
}

/// A look read or changed: the window gets it (the theme), and a change of "Group tool calls" redraws the open chat.
fn show_look(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64, look: &Value) {
    let ungrouped = look["groupTools"] == false;
    if shared.ungrouped.swap(ungrouped, Ordering::SeqCst) != ungrouped {
        if let Some(chat) = shared.chat.lock().unwrap().as_ref() {
            let _ = chat.commands.send(Command::Regroup);
        }
    }
    keep_shown_look(look);
    apply(qt, generation, mine, vec![Change::Look(look.to_string())]);
}

/// This desktop app's version: the package's (`packaging/build-deb.sh` gives it), else the crate's.
const VERSION: &str = match option_env!("OMP_DESKTOP_VERSION") {
    Some(version) => version,
    None => env!("CARGO_PKG_VERSION"),
};

/// Where an update's package is downloaded: the person's cache.
fn updates_folder(version: &str) -> std::path::PathBuf {
    let cache = std::env::var_os("XDG_CACHE_HOME")
        .map(std::path::PathBuf::from)
        .filter(|dir| dir.is_absolute())
        .or_else(|| std::env::var_os("HOME").map(|home| std::path::PathBuf::from(home).join(".cache")))
        .unwrap_or_else(std::env::temp_dir);
    cache.join("omp-desktop").join("updates").join(format!("v{version}"))
}

/// Rests for `long`; false as soon as `connection` has ended. What runs beside a link rests so: one that slept on kept the
/// lost link with it, 0.12 MB each time the line was away.
async fn rested(connection: &Connection, long: Duration) -> bool {
    tokio::time::timeout(long, connection.wait_ended()).await.is_err()
}

/// How long after a link opened what nobody waits for is asked.
const AFTER_THE_REST: Duration = Duration::from_secs(5);

/// Tells the window when what the server checks the person's words with was replaced since this computer saw it: by a new
/// set-up there, or by a program that wants false words of theirs to pass. Asked once for each link, after everything else
/// (the web's `useOtherMark`).
async fn look_at_mark(qt: Qt, generation: Arc<AtomicU64>, mine: u64, connection: Arc<Connection>, server: String) {
    if !connection.has_capability("host.quotes") || !rested(&connection, AFTER_THE_REST).await {
        return;
    }
    connection.when_none_waits().await;
    let Ok(vouched) = connection.call(DEVICES_PORT, "vouched", json!({})).await else { return };
    // None while no device is paired: the server's own page is the person's then.
    let Some(mark) = vouched["mark"].as_str() else { return };
    let Some(path) = omp_core::kept::state_file(omp_core::kept::WORDS_MARKS) else { return };
    let other = omp_core::kept::is_other_mark(&path, &server, mark);
    apply(&qt, &generation, mine, vec![Change::OtherMark(if other { mark.to_owned() } else { String::new() })]);
}

/// How often the server's updates are read again while the app stays connected (it looks on GitHub at most hourly).
const LOOK_EVERY: Duration = Duration::from_secs(60 * 60);

/// The server's updates (`A0.app.appUpdates`, for the update card), and whether the newest release carries this app's
/// package, each time the app gets in and hourly while it stays; a job under way is followed.
async fn look_for_update(qt: Qt, generation: Arc<AtomicU64>, mine: u64, connection: Arc<Connection>) {
    loop {
        let Ok(updates) = connection.call("A0.app", "appUpdates", json!({})).await else { return };
        apply(&qt, &generation, mine, vec![Change::ServerUpdates(updates.to_string())]);
        // The desktop app's own releases (`desktop-v<version>`), numbered apart from the server's.
        let offered = tokio::task::spawn_blocking(|| update::offered(VERSION)).await.ok().flatten();
        apply(&qt, &generation, mine, vec![Change::AppUpdate(offered.unwrap_or_default())]);
        if matches!(updates["job"]["step"].as_str(), Some("downloading" | "installing")) {
            follow_server_update(qt.clone(), Arc::clone(&generation), mine, Arc::clone(&connection)).await;
        }
        if !rested(&connection, LOOK_EVERY).await || generation.load(Ordering::SeqCst) != mine {
            return;
        }
    }
}

/// How often the app's log is read for new errors while the app is connected.
const ERRORS_EVERY: Duration = Duration::from_secs(5);
/// At most this many errors a run go to the server (which writes at most 30 a minute itself).
const ERRORS_TOLD: usize = 20;

/// How often the app's new probe lines go to the server, when there are any (`tell_probes`): the first time soon after
/// connecting, so a short run's start and timings arrive too (both of the owner's runs ended before the first send at
/// 5 minutes, round 28).
const PROBES_FIRST: Duration = Duration::from_secs(20);
const PROBES_EVERY: Duration = Duration::from_secs(120);

/// The probe lines this run adds to the app's own log (`omp_core::applog::probes`: clicks, keys, slow or failed
/// requests, missing icons, warnings), sent every few minutes to the server, which keeps them as a file beside its log
/// (`A0.app.reportClientLog`, `client-logs/omp-desktop-<time>.log`): what the person did can be read there while they
/// use the app (thread "Desktop app: probes and logs"). Lines a failed send leaves go with the next one.
async fn tell_probes(generation: Arc<AtomicU64>, mine: u64, connection: Arc<Connection>) {
    let Some(path) = omp_core::kept::state_file(omp_core::applog::FILE) else { return };
    let mut wait = PROBES_FIRST;
    loop {
        if !rested(&connection, wait).await {
            return;
        }
        wait = PROBES_EVERY;
        if generation.load(Ordering::SeqCst) != mine {
            return;
        }
        let (lines, next) = omp_core::applog::read_from(&path, crate::applog::SENT_TO.load(Ordering::SeqCst));
        let kept = omp_core::applog::probes(&lines);
        if kept.is_empty() {
            crate::applog::SENT_TO.store(next, Ordering::SeqCst);
            continue;
        }
        let mut text = kept.join("\n");
        text.push('\n');
        let text: String = text.chars().take(omp_core::applog::SEND_CHARS).collect();
        let report = json!({ "client": "omp-desktop", "version": VERSION, "text": text });
        if connection.call("A0.app", "reportClientLog", report).await.is_err() {
            return;
        }
        crate::applog::SENT_TO.store(next, Ordering::SeqCst);
    }
}

/// Something the person waited for, `ms` until now: a line in the app's log, and a moment for the server.
fn told_wait(name: &str, ms: u64, screen: &str) {
    let mut wait = json!({ "name": name, "ms": ms });
    if !screen.is_empty() {
        wait["screen"] = json!(screen);
    }
    omp_core::probe::emit("wait", &wait);
    wait["type"] = json!("wait");
    let now = std::time::Instant::now();
    let Value::Object(wait) = wait else { return };
    recorder::event(wait, now.checked_sub(Duration::from_millis(ms)).unwrap_or(now));
}

/// How often the server hears of the slow moments and of how long the app was used, as from the pages; a freeze goes at
/// once (`omp_core::recorder`).
const MOMENTS_EVERY: Duration = Duration::from_secs(60);

/// Tells the server of the moments the person may have noticed, each with what the app did around it, and how long they
/// used the app (`A0.app.reportEvents`): its hourly report and the dashboard's Speed are made from them. What a lost link
/// leaves untold goes over the next one. Meanwhile, pings beside the link say whether a wait is the network's.
async fn tell_moments(generation: Arc<AtomicU64>, mine: u64, connection: Arc<Connection>, origin: String) {
    // A server from before the recordings: the waits alone; it reads the rest off the app's log (`tell_probes`).
    let takes = connection.has_capability("host.moments");
    let mut told: Option<std::time::Instant> = None;
    let mut pings = omp_core::pings::Pings::default();
    loop {
        if generation.load(Ordering::SeqCst) != mine {
            return;
        }
        if told.is_none_or(|at| at.elapsed() >= MOMENTS_EVERY) || recorder::urgent() {
            told = Some(std::time::Instant::now());
            let mut report = recorder::take();
            if let Some(args) = moments_report(&report, takes) {
                let mut told = connection.call("A0.app", "reportEvents", args).await;
                // A server that does not know what did not fit (`cpp/misfits.cpp`) takes nothing of a report with that in it.
                if matches!(told, Err(CallError::App(_))) && report.events.iter().any(is_misfit) {
                    report.events.retain(|event| !is_misfit(event));
                    if let Some(args) = moments_report(&report, takes) {
                        told = connection.call("A0.app", "reportEvents", args).await;
                    }
                }
                if let Err(CallError::Ended(_)) = told {
                    recorder::put_back(report);
                    return;
                }
            }
        }
        // While the app is used, often enough that a ping goes beside a call as soon as it waits.
        let used = recorder::in_use();
        if !rested(&connection, Duration::from_millis(if used { 200 } else { 1_000 })).await {
            return;
        }
        if used {
            pings.tick(&origin);
        }
    }
}

fn is_misfit(event: &Value) -> bool {
    event["type"] == "misfit"
}

/// The report's arguments; none when an older server would hear nothing.
fn moments_report(report: &recorder::Report, takes: bool) -> Option<Value> {
    if takes {
        return Some(json!({ "device": recorder::DEVICE, "events": report.events, "app": VERSION, "useMs": report.use_ms }));
    }
    let waits: Vec<Value> = report
        .events
        .iter()
        .filter(|event| event["type"] == "wait")
        .map(|wait| {
            let mut plain = json!({ "type": "wait", "name": wait["name"], "ms": wait["ms"] });
            if wait["screen"].is_string() {
                plain["screen"] = wait["screen"].clone();
            }
            plain
        })
        .collect();
    (!waits.is_empty()).then(|| json!({ "device": recorder::DEVICE, "events": waits }))
}

/// The QML and JavaScript errors this run adds to the app's own log (`omp_core::applog::errors`), each told once to the
/// server's log (`A0.app.reportClientError`), so a problem shows there without anyone sending anything.
async fn tell_errors(generation: Arc<AtomicU64>, mine: u64, connection: Arc<Connection>) {
    let Some(path) = omp_core::kept::state_file(omp_core::applog::FILE) else { return };
    loop {
        if !rested(&connection, ERRORS_EVERY).await || generation.load(Ordering::SeqCst) != mine {
            return;
        }
        let from = crate::applog::READ_TO.load(Ordering::SeqCst);
        let (lines, next) = omp_core::applog::read_from(&path, from);
        crate::applog::READ_TO.store(next, Ordering::SeqCst);
        for error in omp_core::applog::errors(&lines) {
            let fresh = {
                let mut told = crate::applog::TOLD.lock().unwrap();
                told.len() < ERRORS_TOLD && told.insert(error.clone())
            };
            if !fresh {
                continue;
            }
            let message: String = error.chars().take(2000).collect();
            let report = json!({ "kind": "console", "message": message, "page": format!("omp-desktop {VERSION}") });
            match connection.call("A0.app", "reportClientError", report).await {
                Ok(_) => {}
                // The next link tells it.
                Err(CallError::Ended(_)) => {
                    crate::applog::TOLD.lock().unwrap().remove(&error);
                    crate::applog::READ_TO.store(from, Ordering::SeqCst);
                    return;
                }
                Err(CallError::App(_)) => return,
            }
        }
    }
}

/// Follows the server's update while it goes on: its download's bytes twice a second, its job every 3 seconds, until
/// the job ends (failed, or the server restarting with the new release ends this link: the next one reads again).
async fn follow_server_update(qt: Qt, generation: Arc<AtomicU64>, mine: u64, connection: Arc<Connection>) {
    let mut tick: u32 = 0;
    loop {
        tokio::time::sleep(Duration::from_millis(500)).await;
        if generation.load(Ordering::SeqCst) != mine {
            return;
        }
        // A server older than the progress method refuses it: the job alone says how far it is.
        if let Ok(progress) = connection.call("A0.app", "appUpdateProgress", json!({})).await {
            apply(&qt, &generation, mine, vec![Change::ServerUpdateProgress(json_or_empty(&progress))]);
        }
        tick += 1;
        if tick % 6 != 0 {
            continue;
        }
        let Ok(updates) = connection.call("A0.app", "appUpdates", json!({})).await else {
            apply(&qt, &generation, mine, vec![Change::ServerUpdateProgress(String::new())]);
            return;
        };
        let going = matches!(updates["job"]["step"].as_str(), Some("downloading" | "installing"));
        apply(&qt, &generation, mine, vec![Change::ServerUpdates(updates.to_string())]);
        if !going {
            apply(&qt, &generation, mine, vec![Change::ServerUpdateProgress(String::new())]);
            return;
        }
    }
}

/// Work that blocks (the agent's socket, pkexec), off the runtime's threads.
async fn blocking(work: impl FnOnce() -> Result<Value, String> + Send + 'static) -> Result<Value, String> {
    tokio::task::spawn_blocking(work).await.map_err(|error| error.to_string())?
}

/// One action of the Agent access panel on this computer (`accessCall`). Setting up asks the window's server for a
/// one-time code, which links the computer to it; every other action, but `here`, first checks that the window shows a
/// server and that the agent answers and is linked (`access::refused`).
async fn access_action(
    op: &str,
    args: Value,
    origin: Option<String>,
    connection: Option<Arc<Connection>>,
) -> Result<Value, String> {
    match op {
        "here" => blocking(move || Ok(access::here(origin.as_deref()))).await,
        "setUp" => {
            let origin = origin.ok_or("This window shows no server yet.")?;
            let connection = connection.ok_or("Not connected to the server.")?;
            let made = connection.call("A0.devices", "newCode", json!({})).await.map_err(|error| error.to_string())?;
            let code = made["code"].as_str().ok_or("The server gave no one-time code.")?.to_owned();
            let moving = args["moving"].as_bool().unwrap_or(false);
            blocking(move || access::set_up_here(&origin, &code, moving)).await
        }
        "remove" => {
            blocking(move || {
                if let Some(refusal) = access::refused(origin.as_deref(), access::linked().ok().as_ref(), true) {
                    return Err(refusal);
                }
                access::remove()
            })
            .await
        }
        _ => {
            let op = op.to_owned();
            blocking(move || {
                if let Some(refusal) = access::refused(origin.as_deref(), access::linked().ok().as_ref(), false) {
                    return Err(refusal);
                }
                let (request, password) = access::request_for(&op, &args, std::process::id())
                    .ok_or_else(|| format!("Agent access has no action {op}."))?;
                if password {
                    access::one_dialog(&request)
                } else {
                    access::ask(&request)
                }
            })
            .await
        }
    }
}

/// The computers this server lists for agent access over one connection: listed, then kept current by `changed`, and
/// what runs on them told as it comes (`activity`); an older server, or one without agent access, says so.
async fn follow_machines(qt: Qt, generation: Arc<AtomicU64>, mine: u64, connection: Arc<Connection>) {
    let (changed, activity) = (format!("{ACCESS_PORT}/changed"), format!("{ACCESS_PORT}/activity"));
    let Ok(mut changes) = connection.subscribe(&changed, None) else { return };
    let Ok(mut ran) = connection.subscribe(&activity, None) else { return };
    let listed = match connection.call(ACCESS_PORT, "list", json!({})).await {
        Ok(list) => vec![Change::Machines(list["machines"].to_string()), Change::MachinesProblem(String::new())],
        Err(CallError::App(error)) if error.code == "not_found" || error.code == "invalid_args" => {
            vec![Change::MachinesProblem("Agent access is not enabled on this server.".into())]
        }
        Err(error) => vec![Change::MachinesProblem(format!("The computers could not be listed: {error}"))],
    };
    apply(&qt, &generation, mine, listed);
    loop {
        let change = tokio::select! {
            Some(event) = changes.recv() => Change::Machines(event.payload["machines"].to_string()),
            Some(event) = ran.recv() => Change::Activity(event.payload.to_string()),
            else => break,
        };
        if generation.load(Ordering::SeqCst) != mine {
            break;
        }
        apply(&qt, &generation, mine, vec![change]);
    }
    connection.unsubscribe(&changed);
    connection.unsubscribe(&activity);
}

/// The requests to pair over one connection: listed, then kept current by `changed`; none on an older server.
const SESSION_FILES: &str = "A1.sessionFileStore";
/// `listSessions`' question: a hundred of `folder`'s chats, the ones after `cursor` if given; the first hundred with the
/// pinned ones older than they. Without their subagents, most of the answer and shown nowhere in the list. Each where the
/// server can.
fn chats_asked(connection: &Connection, folder: &str, cursor: Option<&str>) -> Value {
    let mut asked = json!({ "folder": folder, "limit": 100 });
    if let Some(cursor) = cursor {
        asked["cursor"] = json!(cursor);
    }
    if connection.has_capability("host.sessions-without-subagents") {
        asked["withoutSubagents"] = json!(true);
    }
    if cursor.is_none() && connection.has_capability("host.sessions-with-pinned") {
        asked["withPinned"] = json!(true);
    }
    asked
}
const PINS: &str = "A1.sessionPinStore";
const RUNNING: &str = "A0.runningChats";

/// A value as the window reads it: its JSON, or empty for none.
fn json_or_empty(value: &Value) -> String {
    if value.is_null() {
        String::new()
    } else {
        value.to_string()
    }
}

/// The status hub's stream of the app's sections (`A0.status`, `changed`, scope `app`).
const STATUS_APP: &str = "A0.status/changed/app";
/// Its section of the times of the open threads' work (the contracts' `WORK_THREAD_ETAS_SECTION`).
const THREAD_ETAS: &str = "thread-etas";
/// The hub's stream of Workbench's own sections, on a server whose chats share threads (`host.threads-shared`): the times
/// above, and who shares what (the contracts' `WORK_THREAD_SHARES_SECTION`).
const STATUS_THREADS: &str = "A0.status/changed/threads";
const THREAD_SHARES: &str = "thread-shares";
/// What the questions that wait need of the person (`WORK_THREAD_QUESTION_TYPES_SECTION`).
const QUESTION_TYPES: &str = "question-types";
const SORTS: &str = "host.question-types";

/// The questions that go ahead by themselves (`WORK_THREAD_QUESTION_CLOCKS_SECTION`).
const QUESTION_CLOCKS: &str = "question-clocks";
/// And when the providers' sign-ins end (`SIGN_INS_SECTION`).
const SIGN_INS: &str = "sign-ins";

/// The agents and their open jobs, for the chat list (the contracts' `AGENTS_SECTION`), on a server that has agents.
const AGENTS: &str = "agents";
const HAS_AGENTS: &str = "host.agents";
/// The chats that had helpers in the last day (the contracts' `HELPERS_SECTION`).
const HELPERS: &str = "helpers";
const HAS_HELPERS: &str = "host.helpers";
const AGENTS_PORT: &str = "A0.agents";

/// Takes the agents as the server has them now; null: it has none.
fn take_agents(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64, agents: &Value) {
    shared.last_shown().keep(AGENTS_SHOWN, agents);
    apply(qt, generation, mine, vec![Change::Agents(agents.clone())]);
}

/// Takes the chats with helpers as the server has them now; null: it does not say.
fn take_helpers(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64, helpers: &Value) {
    shared.last_shown().keep(HELPERS_SHOWN, helpers);
    apply(qt, generation, mine, vec![Change::Helpers(json_or_empty(helpers))]);
}

/// The status hub's stream of a chat.
fn chat_status(thread_id: &str) -> String {
    format!("A0.status/changed/chat:{thread_id}")
}

/// The answers `take_chat_list` makes the list of.
type ListAnswers = [Result<Value, CallError>; 7];

/// The folder's chats, the pins, the paused and continuing chats and the chats running anywhere, asked for together.
async fn ask_chat_list(connection: &Connection, folder: &str) -> ListAnswers {
    tokio::join!(
        connection.call(SESSION_FILES, "listSessions", chats_asked(connection, folder, None)),
        connection.call(SESSION_FILES, "listPaused", json!({ "folder": folder })),
        connection.call(SESSION_FILES, "listContinuing", json!({ "folder": folder })),
        connection.call(PINS, "list", json!({})),
        connection.call(RUNNING, "list", json!({})),
        connection.call(SESSION_FILES, "listUsagePauses", json!({ "folder": folder })),
        connection.call("A0.chatSession", "usageQueue", json!({})),
    )
    .into()
}

/// The chat list read (`ask_chat_list`) and shown, each answer a failure of its own: an older server without one of them
/// still gives the rest.
fn take_chat_list(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64, connection: &Connection, folder: &str, answers: ListAnswers) {
    let [sessions, paused, continuing, pins, running, marked, queued] = answers;
    let selected = shared.folder.borrow();
    if selected.as_str() != folder || generation.load(Ordering::SeqCst) != mine || connection.ended().is_some() {
        return;
    }
    let mut list = shared.list.lock().unwrap();
    if list.folder() != folder {
        // Words in the search stay as another folder is chosen: they are looked for there.
        let searching = list.is_searching();
        *list = ChatList::new(folder);
        list.set_searching(searching);
    }
    let chats = sessions.ok().map(|sessions| {
        list.read_sessions(&sessions);
        chat_rows(&sessions)
    });
    if let Ok(paused) = paused {
        list.read_paused(&paused);
    }
    if let Ok(continuing) = continuing {
        list.read_continuing(&continuing);
    }
    if let Ok(pins) = pins {
        list.read_pins(&pins);
    }
    if let Ok(running) = &running {
        list.read_running(running);
    }
    if let Ok(marked) = marked {
        list.read_usage(&marked, &queued.unwrap_or(Value::Null));
    }
    // Not read: the chats shown last stay, until it is (`follow_chat_list` asks again).
    if !list.is_read() {
        return;
    }
    let shown = shown_list(&list, chats);
    drop(list);
    drop(selected);
    show_list(qt, shared, generation, mine, shown);
    restatus(shared);
}

/// The list as the sidebar shows it: its folder, its sections, its chats' names when they were read, and their folders.
struct ShownList {
    folder: String,
    sections: String,
    chats: Option<String>,
    folders: Value,
}

fn shown_list(list: &ChatList, chats: Option<String>) -> ShownList {
    let folders: serde_json::Map<String, Value> = list.folders().map(|(id, folder)| (id.to_owned(), json!(folder))).collect();
    ShownList { folder: list.folder().to_owned(), sections: list.sections().to_string(), chats, folders: folders.into() }
}

/// Shows a list just read, and keeps it for the app's next start and the folder's next showing. (It was kept only as the app
/// connected: chats begun since were missing at the next start, and after the first day's pairing all of them were.)
fn show_list(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64, shown: ShownList) {
    let ShownList { folder, sections, chats, folders } = shown;
    {
        let mut known = FOLDERS.lock().unwrap();
        for (id, folder) in folders.as_object().into_iter().flatten() {
            known.insert(id.clone(), folder.as_str().unwrap_or_default().to_owned());
        }
    }
    if let Some(chats) = &chats {
        let kept = json!({ "folder": folder, "sections": sections, "chats": chats, "folders": folders });
        let last = shared.last_shown();
        last.keep(CHATS_SHOWN, &kept);
        last.keep(&chats_of(&folder), &kept);
    }
    apply(qt, generation, mine, vec![Change::ChatList { folder, sections, chats }]);
}

/// The kept list of the folder shown gets the rows there are now.
fn keep_rows(shared: &Shared) {
    let last = shared.last_shown();
    let list = shared.list.lock().unwrap();
    for name in [CHATS_SHOWN.to_owned(), chats_of(list.folder())] {
        if let Some(kept) = last.value(&name).and_then(|kept| list.kept_now(kept)) {
            last.keep(&name, &kept);
        }
    }
}

/// Chats just started, here or on another device, show their first message in the list until omp writes their file, as
/// the web's rows do; a server from before it (`firstPrompts`) refuses, and they stay "New chat" until then.
fn name_starting(qt: &Qt, shared: &Arc<Shared>, generation: &Arc<AtomicU64>, mine: u64, connection: &Arc<Connection>) {
    let unnamed = shared.list.lock().unwrap().unnamed();
    if unnamed.is_empty() {
        return;
    }
    let (qt, shared, generation, connection) = (qt.clone(), Arc::clone(shared), Arc::clone(generation), Arc::clone(connection));
    runtime().spawn(async move {
        let asked = json!({ "threadIds": unnamed });
        let Ok(named) = connection.call("A0.chatSession", "firstPrompts", asked).await else { return };
        if shared.list.lock().unwrap().name_starting(&named) {
            publish_chat_list(&qt, &shared, &generation, mine);
        }
    });
}

/// The folder shown keeps a new chat ready on the server, so New chat opens at once there, as the web's page asks.
fn keep_new_chat_ready(connection: &Arc<Connection>, folder: &str) {
    if folder.is_empty() {
        return;
    }
    let (connection, asked) = (Arc::clone(connection), json!({ "folderPath": folder }));
    runtime().spawn(async move { connection.call("A0.chatSession", "prepareNew", asked).await });
}

/// The open chat's continue time or usage pause changed (the list follows them): its window's status is drawn again.
fn restatus(shared: &Shared) {
    if let Some(chat) = shared.chat.lock().unwrap().as_ref() {
        let _ = chat.commands.send(Command::Restatus);
    }
}

fn publish_chat_list(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64) {
    let list = shared.list.lock().unwrap();
    // The chats shown are those kept from before, until these are read.
    if !list.is_read() {
        return;
    }
    let folder = list.folder().to_owned();
    let sections = list.sections().to_string();
    drop(list);
    apply(qt, generation, mine, vec![Change::ChatList { folder, sections, chats: None }]);
}

/// While a search is on: the chats past the list's first page, read into it page by page. A newer read, or the search's
/// end, stops an earlier one. Asked again at each new link, as the one before took the read under way with it.
fn read_older_chats(qt: &Qt, shared: &Arc<Shared>, generation: &Arc<AtomicU64>, mine: u64, connection: Option<Arc<Connection>>) {
    let read = shared.older_read.fetch_add(1, Ordering::SeqCst) + 1;
    let (on, first, folder) = {
        let list = shared.list.lock().unwrap();
        (list.is_searching(), list.first_cursor(), list.folder().to_owned())
    };
    let (true, Some(first), Some(connection)) = (on, first, connection) else {
        return apply(qt, generation, mine, vec![Change::ReadingOlder(false)]);
    };
    apply(qt, generation, mine, vec![Change::ReadingOlder(true)]);
    let (qt, shared, generation) = (qt.clone(), Arc::clone(shared), Arc::clone(generation));
    runtime().spawn(async move {
        let mut cursor = first;
        loop {
            let page = connection
                .call(SESSION_FILES, "listSessions", chats_asked(&connection, &folder, Some(&cursor)))
                .await;
            if shared.older_read.load(Ordering::SeqCst) != read {
                return;
            }
            // A page that failed ends the read: the chats found so far stay in the search.
            let Ok(page) = page else { break };
            shared.list.lock().unwrap().add_older(&page);
            publish_chat_list(&qt, &shared, &generation, mine);
            match page["nextCursor"].as_str() {
                Some(next) => cursor = next.to_owned(),
                None => break,
            }
        }
        apply(&qt, &generation, mine, vec![Change::ReadingOlder(false)]);
    });
}

/// The chat list over one connection: read when the chosen folder changes, then kept current by the server's events.
/// A change to the folder's files, or a turn that starts or ends, reads the folder's chats again a moment later;
/// pauses, continues, pins and the running chats are placed or read as they come. Ends with the connection. It starts as the
/// link is up, with the folder that is `likely` shown; `settles` once that is known (never on a link that was lost first).
async fn follow_chat_list(
    qt: Qt,
    shared: Arc<Shared>,
    generation: Arc<AtomicU64>,
    mine: u64,
    connection: Arc<Connection>,
    likely: Option<String>,
    settles: tokio::sync::oneshot::Receiver<()>,
) {
    let streams = [
        format!("{SESSION_FILES}/changed"),
        format!("{SESSION_FILES}/runningChanged"),
        format!("{SESSION_FILES}/pauseChanged"),
        format!("{SESSION_FILES}/continueChanged"),
        format!("{SESSION_FILES}/usagePauseChanged"),
        format!("{PINS}/changed"),
        format!("{RUNNING}/changed"),
    ];
    let mut receivers = Vec::new();
    for stream in &streams {
        let Ok(events) = connection.subscribe(stream, None) else { return };
        receivers.push(events);
    }
    let [mut files, mut turns, mut pauses, mut continues, mut usage, mut pins, mut running]: [_; 7] =
        receivers.try_into().unwrap_or_else(|_| unreachable!());
    // On a server with the status hub (`host.status`) the running chats come pushed, as the app scope's `running`
    // section: no read of the list after each change (88 reads a day on the owner's desktop, Dec 20). Followed from the
    // stream's start and read once; the stream's events up to the read's seq are in what it read.
    let mut status = if connection.has_capability("host.status") {
        connection.subscribe(STATUS_APP, Some(0)).ok()
    } else {
        None
    };
    let (answers, hub, settled) = tokio::join!(
        async {
            match &likely {
                Some(folder) => Some(ask_chat_list(&connection, folder).await),
                None => None,
            }
        },
        async {
            match &status {
                Some(_) => Some(connection.call("A0.status", "read", json!({ "scope": "app" })).await),
                None => None,
            }
        },
        settles,
    );
    if settled.is_err() {
        for stream in streams.iter().map(String::as_str).chain(status.is_some().then_some(STATUS_APP)) {
            connection.unsubscribe(stream);
        }
        return;
    }
    let mut folders = shared.folder.subscribe();
    let mut folder = folders.borrow_and_update().clone();
    let answers = match answers {
        Some(answers) if likely.as_deref() == Some(folder.as_str()) => answers,
        _ => ask_chat_list(&connection, &folder).await,
    };
    take_chat_list(&qt, &shared, &generation, mine, &connection, &folder, answers);
    if shared.list.lock().unwrap().is_searching() {
        read_older_chats(&qt, &shared, &generation, mine, Some(Arc::clone(&connection)));
    }
    name_starting(&qt, &shared, &generation, mine, &connection);
    keep_new_chat_ready(&connection, &folder);
    let (keeper, news) = tokio::sync::mpsc::unbounded_channel();
    runtime().spawn(keep_current(Arc::clone(&shared), Arc::clone(&generation), mine, Arc::clone(&connection), news));
    let mut status_seq = 0;
    if !connection.has_capability(HAS_AGENTS) {
        take_agents(&qt, &shared, &generation, mine, &Value::Null);
    }
    if !connection.has_capability(HAS_HELPERS) {
        take_helpers(&qt, &shared, &generation, mine, &Value::Null);
    }
    // `follow_threads` has them from Workbench's own sections there.
    let etas_here = !connection.has_capability("host.threads-shared");
    if let Some(read) = hub {
        match read {
            Ok(read) => {
                status_seq = read["seq"].as_u64().unwrap_or(0);
                if etas_here {
                    apply(&qt, &generation, mine, vec![Change::ThreadEtas(json_or_empty(&read["sections"][THREAD_ETAS]))]);
                }
                if let Some(agents) = read["sections"].get(AGENTS) {
                    take_agents(&qt, &shared, &generation, mine, agents);
                }
                if let Some(helpers) = read["sections"].get(HELPERS) {
                    take_helpers(&qt, &shared, &generation, mine, helpers);
                }
                if let Some(listed) = read["sections"].get("running") {
                    shared.list.lock().unwrap().read_running(listed);
                    publish_chat_list(&qt, &shared, &generation, mine);
                    take_running(&qt, &shared, &connection, listed);
                }
            }
            Err(_) => {
                connection.unsubscribe(STATUS_APP);
                status = None;
            }
        }
    }
    if status.is_none() {
        if let Ok(listed) = connection.call(RUNNING, "list", json!({})).await {
            take_running(&qt, &shared, &connection, &listed);
        }
    }
    // The folder's chats are read again this long after the last change that asks for it, and a read that failed again
    // after a while.
    const SETTLE: Duration = Duration::from_millis(300);
    const AGAIN: Duration = Duration::from_secs(5);
    let again = |shared: &Shared| (!shared.list.lock().unwrap().is_read()).then(|| tokio::time::Instant::now() + AGAIN);
    let mut reread: Option<tokio::time::Instant> = again(&shared);
    loop {
        if generation.load(Ordering::SeqCst) != mine {
            break;
        }
        let ours = |payload: &Value| payload["folder"].as_str() == Some(folder.as_str());
        let settle = async {
            match reread {
                Some(at) => tokio::time::sleep_until(at).await,
                None => std::future::pending().await,
            }
        };
        let pushed = async {
            match status.as_mut() {
                Some(events) => events.recv().await,
                None => std::future::pending().await,
            }
        };
        tokio::select! {
            _ = connection.wait_ended() => break,
            Some(event) = pushed => {
                if event.seq > status_seq {
                    status_seq = event.seq;
                    let value = &event.payload["value"];
                    if event.payload["section"] == "running" {
                        shared.list.lock().unwrap().read_running(value);
                        publish_chat_list(&qt, &shared, &generation, mine);
                        take_running(&qt, &shared, &connection, value);
                    } else if event.payload["section"] == AGENTS {
                        take_agents(&qt, &shared, &generation, mine, value);
                    } else if event.payload["section"] == HELPERS {
                        take_helpers(&qt, &shared, &generation, mine, value);
                    } else if etas_here && event.payload["section"] == THREAD_ETAS {
                        apply(&qt, &generation, mine, vec![Change::ThreadEtas(json_or_empty(value))]);
                    }
                }
            }
            Ok(()) = folders.changed() => {
                folder = folders.borrow_and_update().clone();
                let answers = ask_chat_list(&connection, &folder).await;
                take_chat_list(&qt, &shared, &generation, mine, &connection, &folder, answers);
                if shared.list.lock().unwrap().is_searching() {
                    read_older_chats(&qt, &shared, &generation, mine, Some(Arc::clone(&connection)));
                }
                reread = again(&shared);
                keep_new_chat_ready(&connection, &folder);
                let _ = keeper.send(FileNews::Listed);
            }
            Some(event) = files.recv() => {
                if let (Some(id), Some(file)) = (event.payload["id"].as_str(), event.payload["sessionFile"].as_str()) {
                    let _ = keeper.send(if event.payload["kind"] == "removed" {
                        shared.list.lock().unwrap().removed(id);
                        FileNews::Gone(id.to_owned())
                    } else {
                        FileNews::Grown(current::Chat { id: id.to_owned(), file: file.to_owned(), version: None })
                    });
                }
                if ours(&event.payload) {
                    reread = Some(tokio::time::Instant::now() + SETTLE);
                }
            }
            Some(event) = turns.recv() => {
                if event.payload["busy"] == false {
                    let _ = keeper.send(FileNews::Listed);
                }
                if ours(&event.payload) {
                    if let (Some(id), Some(busy)) = (event.payload["id"].as_str(), event.payload["busy"].as_bool()) {
                        shared.list.lock().unwrap().running_changed(id, busy);
                        publish_chat_list(&qt, &shared, &generation, mine);
                        name_starting(&qt, &shared, &generation, mine, &connection);
                    }
                    reread = Some(tokio::time::Instant::now() + SETTLE);
                }
            }
            Some(event) = pauses.recv() => {
                if let (true, Some(id)) = (ours(&event.payload), event.payload["id"].as_str()) {
                    shared.list.lock().unwrap().pause_changed(id, !event.payload["pausedAt"].is_null());
                    publish_chat_list(&qt, &shared, &generation, mine);
                }
            }
            Some(event) = continues.recv() => {
                if let (true, Some(id)) = (ours(&event.payload), event.payload["id"].as_str()) {
                    shared.list.lock().unwrap().continue_changed(id, event.payload["continuesAt"].as_i64());
                    publish_chat_list(&qt, &shared, &generation, mine);
                    restatus(&shared);
                }
            }
            Some(event) = usage.recv() => {
                if let Some(id) = event.payload["id"].as_str() {
                    shared.list.lock().unwrap().usage_changed(id, &event.payload["percent"], &event.payload["hold"]);
                    restatus(&shared);
                }
            }
            Some(_) = pins.recv() => {
                if let Ok(listed) = connection.call(PINS, "list", json!({})).await {
                    shared.list.lock().unwrap().read_pins(&listed);
                    publish_chat_list(&qt, &shared, &generation, mine);
                }
                // A chat pinned just now can be older than the list's page: the list's answer brings it.
                reread = Some(tokio::time::Instant::now() + SETTLE);
            }
            Some(_) = running.recv() => {
                // The hub pushes the list itself.
                if status.is_some() {
                    continue;
                }
                if let Ok(listed) = connection.call(RUNNING, "list", json!({})).await {
                    shared.list.lock().unwrap().read_running(&listed);
                    publish_chat_list(&qt, &shared, &generation, mine);
                    take_running(&qt, &shared, &connection, &listed);
                }
            }
            () = settle => {
                reread = None;
                let listed = connection.call(SESSION_FILES, "listSessions", chats_asked(&connection, &folder, None)).await;
                if let Ok(listed) = listed {
                    let mut list = shared.list.lock().unwrap();
                    list.read_sessions(&listed);
                    let shown = shown_list(&list, Some(chat_rows(&listed)));
                    drop(list);
                    show_list(&qt, &shared, &generation, mine, shown);
                } else {
                    reread = again(&shared);
                }
            }
            else => break,
        }
    }
    if status.is_some() {
        connection.unsubscribe(STATUS_APP);
    }
    for stream in &streams {
        connection.unsubscribe(stream);
    }
}

async fn follow_devices(qt: Qt, generation: Arc<AtomicU64>, mine: u64, connection: Arc<Connection>) {
    let Ok(mut events) = connection.subscribe(&format!("{DEVICES_PORT}/changed"), None) else { return };
    if let Ok(overview) = connection.call(DEVICES_PORT, "list", json!({})).await {
        apply(&qt, &generation, mine, vec![Change::PairingRequests(requests_json(&overview))]);
    }
    while let Some(event) = events.recv().await {
        if generation.load(Ordering::SeqCst) != mine {
            break;
        }
        apply(&qt, &generation, mine, vec![Change::PairingRequests(requests_json(&event.payload))]);
    }
    connection.unsubscribe(&format!("{DEVICES_PORT}/changed"));
}

/// The inbox as QML draws it, sent to the window.
fn publish_inbox(qt: &Qt, shared: &Shared) {
    let rows = shared.inbox.lock().unwrap().to_json().to_string();
    let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.set_inbox(QString::from(rows.as_str())));
}

/// Says that a control's change failed, in the words the web app's box uses.
fn could_not_change(why: impl std::fmt::Display) -> ChatChange {
    ChatChange::Problem(format!("Could not change it: {why}"))
}

/// The running chats read again: who waits for you now (and no longer), and whose turn ended out of view, go to the
/// inbox. A chat other than the open one that starts waiting, or whose turn ends while `completion.notify` is on for
/// its folder, raises its notification (the window shows it only while in the background). The first read after the
/// app starts tells the inbox who waits and notifies nothing.
fn take_running(qt: &Qt, shared: &Arc<Shared>, connection: &Arc<Connection>, listed: &Value) {
    let after = inbox::running_of(listed);
    let open: Vec<String> = shared.chat_id().into_iter().collect();
    let before = shared.running.lock().unwrap().replace(after.clone());
    let first = before.is_none();
    let mut changes = inbox::transitions(before.as_deref().unwrap_or(&[]), &after, &open);
    if !changes.done.is_empty() {
        if let Some(agents) = shared.last_shown().value(AGENTS_SHOWN) {
            changes.leave_out(&agents);
        }
    }
    let at = now();
    let mut waiting_notices = Vec::new();
    let mut changed = false;
    {
        let mut rows = shared.inbox.lock().unwrap();
        rows.leave_out_open(&mut changes, &after);
        for (chat, waiting) in &changes.waiting {
            let was = before.as_deref().unwrap_or(&[]).iter().any(|known| known.chat.thread_id == chat.thread_id && known.state == "waiting");
            changed |= rows.set_waiting(chat, *waiting, at);
            if *waiting && !was && !first && !open.contains(&chat.thread_id) {
                waiting_notices.push(if chat.title.is_empty() { "A chat".to_owned() } else { chat.title.clone() });
            }
        }
        if !first {
            for chat in &changes.done {
                rows.add(&chat.chat, &Attention::Done, at);
                changed = true;
            }
        }
    }
    if changed {
        publish_inbox(qt, shared);
    }
    for summary in waiting_notices {
        let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
            session.chat_notice(QString::from(summary.as_str()), QString::from("Waiting for you"))
        });
    }
    if !first {
        for chat in changes.done {
            runtime().spawn(done_notice(qt.clone(), Arc::clone(connection), chat));
        }
    }
}

/// Another chat's turn ended: omp's `Complete` for it when `completion.notify` (on unless "off") is on in its folder.
async fn done_notice(qt: Qt, connection: Arc<Connection>, chat: Running) {
    let read = connection.call("A1.configStore", "read", json!({ "key": "completion.notify", "folder": chat.folder })).await;
    let value = read.ok().filter(|entry| entry["secret"] == false).map(|entry| entry["value"].clone());
    if value.as_ref().and_then(Value::as_str) == Some("off") {
        return;
    }
    let summary = if chat.chat.title.is_empty() { "omp".to_owned() } else { chat.chat.title };
    let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
        session.chat_notice(QString::from(summary.as_str()), QString::from("Complete"))
    });
}

/// The open chat's run settled while the window was in the background: its outcome goes to the inbox, named as the
/// running chats name it (else as the chat list does), until the chat is seen.
fn open_outcome(qt: &Qt, shared: &Shared, thread_id: &str, session_file: Option<&str>, attention: &Attention) {
    let known = shared.running.lock().unwrap().as_ref().and_then(|chats| chats.iter().find(|chat| chat.chat.thread_id == thread_id).map(|chat| chat.chat.clone()));
    let chat = known.unwrap_or_else(|| InboxChat {
        thread_id: thread_id.to_owned(),
        session_file: session_file.unwrap_or("").to_owned(),
        title: shared.list.lock().unwrap().title(thread_id).unwrap_or("").to_owned(),
    });
    shared.inbox.lock().unwrap().add(&chat, attention, now());
    publish_inbox(qt, shared);
}

/// A run of the open chat settled: omp's notification for it when its setting is on (`completion.notify`, on unless
/// "off"; `error.notify`, off unless "on"), as the setting in force for the chat's folder reads. The window raises it
/// only while it is in the background. An omp that quit or could not start raises nothing, as in omp's terminal.
async fn settled_notice(qt: Qt, folder: String, connection: Arc<Connection>, attention: Attention) {
    let (key, body) = match attention {
        Attention::Done => ("completion.notify", "Complete"),
        Attention::Error(_) => ("error.notify", "Stopped with error"),
        Attention::Crashed(_) | Attention::Unstarted(_) => return,
    };
    let read = connection.call("A1.configStore", "read", json!({ "key": key, "folder": folder })).await;
    let value = read.ok().filter(|entry| entry["secret"] == false).map(|entry| entry["value"].clone());
    let on = match key {
        "completion.notify" => value.as_ref().and_then(Value::as_str) != Some("off"),
        _ => value.as_ref().and_then(Value::as_str) == Some("on"),
    };
    if on {
        let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.turn_settled(QString::from(body)));
    }
}

/// Workbench over one connection: the list read, then each `changed` placed (or the list read again), the thread shown
/// kept current; ends with the connection, whose next one starts it again.
async fn follow_threads(qt: Qt, shared: Arc<Shared>, generation: Arc<AtomicU64>, mine: u64, connection: Arc<Connection>) {
    let Ok(mut events) = connection.subscribe(threads::CHANGED, None) else { return };
    // What an earlier run of the app still had on its way goes on: the server may have it already, and then takes it once.
    if !shared.outbox_read.swap(true, Ordering::SeqCst) {
        let server = shared.server.lock().unwrap().clone();
        let here = |other: &str| other == server || (local::is_local_origin(other) && local::is_local_origin(&server));
        let (mut kept, late) = Outbox::resume(outbox::file(), here, now().max(0) as u64);
        let going = kept.posts().to_vec();
        {
            let mut outbox = shared.outbox.lock().unwrap();
            // Posts made before the first link of this run stay.
            for post in outbox.posts().to_vec() {
                kept.keep(post);
            }
            *outbox = kept;
        }
        for post in going {
            in_order(&server, lane_of(&post), send_post(qt.clone(), Arc::clone(&shared), Arc::clone(&generation), mine, post));
        }
        for post in late {
            post_back(&qt, &post, "it waited for a day");
        }
        apply(&qt, &generation, mine, vec![going_now(&shared)]);
    }
    // Workbench's own sections, followed from the stream's start and read once; the events up to the read's seq are in it.
    let mut status = if connection.has_capability("host.threads-shared") {
        connection.subscribe(STATUS_THREADS, Some(0)).ok()
    } else {
        // An older server shares nothing, whatever was kept of a newer one.
        shared.workbench.lock().unwrap().shares = Value::Null;
        apply(&qt, &generation, mine, vec![Change::ThreadShares(String::new()), Change::SignInEnds(String::new())]);
        take_types(&qt, &shared, &generation, mine, &Value::Null);
        take_clocks(&qt, &shared, &generation, mine, &Value::Null);
        None
    };
    let mut status_seq = 0;
    let follows = status.is_some();
    let said = async {
        if !follows {
            return None;
        }
        connection.call("A0.status", "read", json!({ "scope": "threads" })).await.ok()
    };
    let ((), said) = tokio::join!(read_list(&qt, &shared, &generation, mine, &connection), said);
    if let Some(read) = said {
        status_seq = read["seq"].as_u64().unwrap_or(0);
        let (etas, ends) = (&read["sections"][THREAD_ETAS], &read["sections"][SIGN_INS]);
        let changes = vec![Change::ThreadEtas(json_or_empty(etas)), Change::SignInEnds(json_or_empty(ends))];
        apply(&qt, &generation, mine, changes);
        let types = read["sections"].get(QUESTION_TYPES).cloned().unwrap_or_else(|| json!({}));
        let sorts = connection.has_capability(SORTS);
        take_types(&qt, &shared, &generation, mine, if sorts { &types } else { &Value::Null });
        let clocks = read["sections"].get(QUESTION_CLOCKS).cloned().unwrap_or_else(|| json!({}));
        take_clocks(&qt, &shared, &generation, mine, &clocks);
        let shares = read["sections"].get(THREAD_SHARES).cloned().unwrap_or_else(|| json!({}));
        take_shares(&qt, &shared, &generation, mine, &connection, shares).await;
    }
    for place in PLACES {
        read_shown(&qt, &shared, &generation, mine, &connection, place).await;
    }
    loop {
        let pushed = async {
            match status.as_mut() {
                Some(events) => events.recv().await,
                None => std::future::pending().await,
            }
        };
        tokio::select! {
            changed = events.recv() => {
                let Some(event) = changed else { break };
                if generation.load(Ordering::SeqCst) != mine {
                    break;
                }
                take_change(&qt, &shared, &generation, mine, &connection, &event.payload).await;
            }
            Some(event) = pushed => {
                if generation.load(Ordering::SeqCst) != mine {
                    break;
                }
                if event.seq <= status_seq {
                    continue;
                }
                status_seq = event.seq;
                let value = &event.payload["value"];
                if event.payload["section"] == THREAD_SHARES {
                    take_shares(&qt, &shared, &generation, mine, &connection, value.clone()).await;
                } else if event.payload["section"] == QUESTION_TYPES {
                    take_types(&qt, &shared, &generation, mine, value);
                } else if event.payload["section"] == QUESTION_CLOCKS {
                    take_clocks(&qt, &shared, &generation, mine, value);
                } else if event.payload["section"] == THREAD_ETAS {
                    apply(&qt, &generation, mine, vec![Change::ThreadEtas(json_or_empty(value))]);
                } else if event.payload["section"] == SIGN_INS {
                    apply(&qt, &generation, mine, vec![Change::SignInEnds(json_or_empty(value))]);
                }
            }
        }
    }
    connection.unsubscribe(threads::CHANGED);
    if follows {
        connection.unsubscribe(STATUS_THREADS);
    }
}

/// Workbench's list as the window gets it: whole, its ids, and how many of its threads wait on the person.
#[derive(Default)]
struct ListShown {
    json: String,
    ids: String,
    waiting: i32,
}

impl ListShown {
    fn of(shared: &Shared, list: &Value, types: &Value) -> Self {
        // While the types are on their way none is counted, so that the number never shrinks as they come.
        let coming = types.is_null() && shared.connection().is_some_and(|connection| connection.has_capability(SORTS));
        let waiting = if coming { 0 } else { threads::waiting(list, types) };
        ListShown { json: list.to_string(), ids: threads::ids(list), waiting }
    }
}

/// The list as the window shows it: the server's, with the threads on their way in front and what was pressed on one.
fn list_shown(shared: &Shared) -> ListShown {
    let workbench = shared.workbench.lock().unwrap();
    let outbox = shared.outbox.lock().unwrap();
    let presses = shared.thread_presses.lock().unwrap();
    match &workbench.list {
        Some(list) if outbox.posts().is_empty() && presses.now().is_empty() => ListShown::of(shared, list, &workbench.types),
        Some(list) => {
            let mut list = outbox.with_threads(list);
            for thread in list["threads"].as_array_mut().into_iter().flatten() {
                threads::with_edits(thread, presses.now());
            }
            ListShown::of(shared, &list, &threads::with_types(&workbench.types, presses.now()))
        }
        None => ListShown::default(),
    }
}

/// What was pressed on the pages and is on its way, as `Session.presses` gives it.
fn presses_shown(shared: &Shared) -> String {
    let presses = shared.page_presses.lock().unwrap();
    if presses.now().is_empty() {
        return String::new();
    }
    Value::from(presses.now().iter().map(|press| press.makes.clone()).collect::<Vec<_>>()).to_string()
}

fn show_presses(qt: &Qt, shared: &Shared) {
    let presses = presses_shown(shared);
    let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| session.set_presses(QString::from(presses.as_str())));
}

/// The chats that share threads, with what was pressed on them since; None before they are read.
fn shares_now(shared: &Shared) -> Option<Change> {
    let workbench = shared.workbench.lock().unwrap();
    let presses = shared.thread_presses.lock().unwrap();
    (!workbench.shares.is_null()).then(|| Change::ThreadShares(threads::with_shares(&workbench.shares, presses.now()).to_string()))
}

/// What the questions that wait need, with what was pressed on them since.
fn types_now(shared: &Shared) -> Change {
    let workbench = shared.workbench.lock().unwrap();
    let presses = shared.thread_presses.lock().unwrap();
    Change::QuestionTypes(json_or_empty(&threads::with_types(&workbench.types, presses.now())))
}

/// The questions that go ahead by themselves, without those the person stopped since.
fn clocks_now(shared: &Shared) -> Change {
    let workbench = shared.workbench.lock().unwrap();
    let presses = shared.thread_presses.lock().unwrap();
    Change::QuestionClocks(json_or_empty(&threads::with_clocks(&workbench.clocks, presses.now())))
}

/// The questions whose answer is on its way.
fn going_now(shared: &Shared) -> Change {
    let questions: Vec<String> = shared.outbox.lock().unwrap().posts().iter().filter_map(Outgoing::question).collect();
    Change::AnswersGoing(questions.join(" "))
}

/// The thread open in `place`, with the messages on their way into it and what was pressed on it; empty for none.
fn thread_shown(shared: &Shared, place: Place) -> String {
    let workbench = shared.workbench.lock().unwrap();
    let outbox = shared.outbox.lock().unwrap();
    let open = &workbench.open[place as usize];
    let Some(mut thread) = outbox.with_messages(&open.id, open.thread.as_ref()) else { return String::new() };
    threads::with_edits(&mut thread["summary"], shared.thread_presses.lock().unwrap().now());
    thread.to_string()
}

/// Shows what is on its way to Workbench, or no longer is.
fn show_posts(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64) {
    let mut changes: Vec<Change> = PLACES.iter().map(|&place| Change::Thread(place, thread_shown(shared, place))).collect();
    // Before the list is read once there is nothing to add to: it says that it is loading.
    let list = list_shown(shared);
    if !list.json.is_empty() {
        changes.insert(0, Change::Threads(list));
    }
    changes.extend(shares_now(shared));
    changes.push(types_now(shared));
    changes.push(clocks_now(shared));
    changes.push(going_now(shared));
    apply(qt, generation, mine, changes);
}

/// The pictures of what did not go are in a message box again: they go up as those do.
fn again_in_box(shared: &Arc<Shared>, images: &[Value]) {
    for image in images {
        start_picture(shared, image["mimeType"].as_str().unwrap_or_default(), image["data"].as_str().unwrap_or_default());
    }
}

/// A post that did not go is for its box again, with its pictures; what a question was given, for the page that asks it.
fn post_back(qt: &Qt, post: &Outgoing, why: &str) {
    if post.question().is_some() {
        return answer_ended(qt, post, why);
    }
    for_box_again(qt, post.from_box(), post.words(), why, post.images());
}

/// Says what became of what a question was given; `why` is empty when the server has it.
fn answer_ended(qt: &Qt, post: &Outgoing, why: &str) {
    let ended = [post.id.clone(), why.to_owned(), post.args.to_string()];
    let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
        let [id, problem, args] = ended.map(|text| QString::from(text.as_str()));
        session.answer_posted(id, problem, args);
    });
}

/// The jobs given that the server has not taken yet, kept on this computer as Workbench's posts are (`outbox.rs`).
fn jobs_given<T>(change: impl FnOnce(&mut Vec<Value>) -> T) -> Option<T> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap();
    let file = kept::state_file("agent-jobs.json")?;
    let mut jobs = kept::read(&file).as_array().cloned().unwrap_or_default();
    let said = change(&mut jobs);
    kept::write(&file, &Value::Array(jobs));
    Some(said)
}

fn for_box_again(qt: &Qt, from: String, words: &str, why: &str, images: &[Value]) {
    let [words, why, pictures] = [words.to_owned(), why.to_owned(), attachments::box_pictures(images)];
    let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
        let [from, words, why, pictures] = [from, words, why, pictures].map(|text| QString::from(text.as_str()));
        session.post_failed(from, words, why, pictures);
    });
}

/// Sends one post on its own (`Session::post`) until the server has it, and says what came of it.
async fn send_post(qt: Qt, shared: Arc<Shared>, generation: Arc<AtomicU64>, mine: u64, mut post: Outgoing) {
    let started = std::time::Instant::now();
    let mut args = post.args.clone();
    let mut failure = None;
    if post.method == "message" {
        // A message written in a thread that is on its way itself goes once that has arrived.
        let into = args["id"].as_str().unwrap_or_default().to_owned();
        loop {
            let (real, going) = {
                let outbox = shared.outbox.lock().unwrap();
                (outbox.real_id(&into), outbox.posts().iter().any(|post| post.id == into))
            };
            match real {
                Some(real) => {
                    args["id"] = json!(real);
                    break;
                }
                None if going => tokio::time::sleep(Duration::from_millis(250)).await,
                None => {
                    failure = Some("its thread was not opened".to_owned());
                    break;
                }
            }
        }
    }
    let sent = match failure {
        Some(why) => Err(why),
        None => {
            let ahead = pictures_ahead(&shared.server.lock().unwrap());
            let images = post.images().to_vec();
            let inside = ahead.ready(&images).await.map(|ready| {
                args["images"] = json!(ready.named);
                if ready.lighter() {
                    let text = json!(pictures_ahead::with_sizes(post.words(), &ready.sizes));
                    args["text"] = text.clone();
                    post.args["text"] = text;
                    post.args["images"] = json!(ready.inside);
                    shared.outbox.lock().unwrap().goes_with(&post.id, &post.args);
                }
                let mut inside = args.clone();
                inside["images"] = json!(ready.inside);
                inside
            });
            let sent = post_once(&shared, &post.method, args, inside, Some(&post.send_id)).await;
            if sent.is_ok() {
                ahead.forget(&images);
            }
            sent
        }
    };
    let summary = match sent {
        Ok((summary, _)) => summary,
        // Its window closed, and its link with it: it stays kept, for the next one that shows this server.
        Err(_) if shared.closed.load(Ordering::SeqCst) => return,
        Err(why) => {
            shared.outbox.lock().unwrap().done(&post.id, None);
            show_posts(&qt, &shared, &generation, mine);
            again_in_box(&shared, post.images());
            return post_back(&qt, &post, &why);
        }
    };
    let thread = summary["id"].as_str().unwrap_or_default().to_owned();
    let opens = post.method == "open";
    {
        let mut workbench = shared.workbench.lock().unwrap();
        shared.outbox.lock().unwrap().done(&post.id, opens.then_some(thread.as_str()));
        if post.question().is_some() {
            // The server's word on it comes on its own (`question-types`), maybe later than its answer.
            threads::waits_no_more(&mut workbench.types, &post.args);
        }
        if opens {
            // The thread opened under its stand-in goes on as it was, and one not opened yet opens with no read.
            let read = Outbox::opened(&post, &summary);
            workbench.kept.entry(thread.clone()).or_insert(read.clone());
            for open in workbench.open.iter_mut().filter(|open| open.id == post.id) {
                *open = OpenThread { id: thread.clone(), thread: Some(read.clone()) };
            }
        }
        // What an answer comes back with counts the questions put away too: the change told beside it does not.
        if post.question().is_none() {
            let change = json!({ "id": summary["id"], "at": summary["updatedAt"], "summary": summary });
            if let Some(next) = workbench.list.as_ref().and_then(|list| threads::with_change(list, &change)) {
                workbench.list = Some(next);
            }
        }
    }
    show_posts(&qt, &shared, &generation, mine);
    if post.question().is_some() {
        return answer_ended(&qt, &post, "");
    }
    let took = started.elapsed().as_millis().min(i32::MAX as u128) as i32;
    let _ = qt.on_window(move |session: Pin<&mut qobject::Session>| {
        session.posted(QString::from(post.id.as_str()), QString::from(thread.as_str()), took);
    });
}

/// One change to Workbench: placed in the list and the thread shown when it can be, else they are read again.
async fn take_change(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64, connection: &Connection, change: &Value) {
    keep_change(shared, connection, change);
    let placed = {
        let mut workbench = shared.workbench.lock().unwrap();
        let next = workbench.list.as_ref().and_then(|list| threads::with_change(list, change));
        if let Some(next) = &next {
            workbench.list = Some(next.clone());
        }
        next
    };
    match placed {
        Some(_) => apply(qt, generation, mine, vec![Change::Threads(list_shown(shared))]),
        None => read_list(qt, shared, generation, mine, connection).await,
    }
    for place in PLACES {
        let placed = {
            let mut workbench = shared.workbench.lock().unwrap();
            let open = &workbench.open[place as usize];
            if open.id.is_empty() || change["id"].as_str() != Some(open.id.as_str()) {
                continue;
            }
            // Read ahead and current, the change is in the kept thread already.
            let next = if workbench.fresh.contains(&open.id) {
                workbench.kept.get(&open.id).cloned()
            } else {
                threads::after_change(open.thread.as_ref(), change)
            };
            let placed = next.is_some();
            if placed {
                workbench.open[place as usize].thread = next;
            }
            placed
        };
        if placed {
            apply(qt, generation, mine, vec![Change::Thread(place, thread_shown(shared, place))]);
        } else {
            read_shown(qt, shared, generation, mine, connection, place).await;
        }
    }
}

async fn read_list(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64, connection: &Connection) {
    let asked = {
        let workbench = shared.workbench.lock().unwrap();
        threads::asked(workbench.list.as_ref(), workbench.all, connection.has_capability("host.threads-since"))
    };
    match connection.call(threads::PORT, "list", asked).await {
        Ok(answer) => {
            let mut workbench = shared.workbench.lock().unwrap();
            let news = workbench.list.as_ref().filter(|_| answer["since"] == "found");
            let list = news.and_then(|held| threads::with_news(held, &answer)).unwrap_or(answer);
            shared.last_shown().keep(THREADS_SHOWN, &list);
            workbench.list = Some(list);
            drop(workbench);
            apply(qt, generation, mine, vec![Change::Threads(list_shown(shared)), Change::ThreadsProblem(String::new())]);
        }
        Err(error) => apply(qt, generation, mine, vec![Change::ThreadsProblem(error.to_string())]),
    }
}

/// Reads the thread open in `place`, if any; one no longer open there when the read comes back is dropped.
async fn read_shown(qt: &Qt, shared: &Shared, generation: &Arc<AtomicU64>, mine: u64, connection: &Connection, place: Place) {
    let id = shared.workbench.lock().unwrap().open[place as usize].id.clone();
    if id.is_empty() {
        return;
    }
    let kept = shared.workbench.lock().unwrap().kept.get(&id).cloned();
    let Ok(thread) = threads::read(connection, &id, kept).await else { return };
    let server = shared.server.lock().unwrap().clone();
    if let Some(question) = answers::question(&server, threads::PORT, "read", &json!({ "id": id })) {
        ANSWERS.keep(&question, &thread.to_string());
    }
    let mut workbench = shared.workbench.lock().unwrap();
    // Kept current from here on (`keep_change`), it opens with no read, unless the list has heard of something newer.
    let newest = workbench.list.as_ref().and_then(|list| list["threads"].as_array())
        .and_then(|all| all.iter().find(|each| each["id"] == id.as_str())).and_then(|each| each["updatedAt"].as_u64());
    workbench.on_connection(connection);
    workbench.kept.insert(id.clone(), thread.clone());
    if newest.is_none_or(|newest| thread["summary"]["updatedAt"].as_u64().is_some_and(|read| read >= newest)) {
        workbench.fresh.insert(id.clone());
    }
    if workbench.open[place as usize].id != id {
        return;
    }
    workbench.open[place as usize].thread = Some(thread);
    drop(workbench);
    apply(qt, generation, mine, vec![Change::Thread(place, thread_shown(shared, place))]);
}

/// Keeps the open chat's model line once its model and thinking level are both in (`kept::MODEL_LINES`).
fn keep_model_line(session: &qobject::Session) {
    let (id, model, thinking) = (session.chat_id().to_string(), session.model().to_string(), session.thinking().to_string());
    if model.is_empty() || thinking.is_empty() {
        return;
    }
    // A new chat has no id until its first message: its line is the one a new chat shows next.
    let id = if id.is_empty() { kept::NEW_CHAT.to_owned() } else { id };
    if let Some(path) = kept::state_file(kept::MODEL_LINES) {
        kept::keep_model_line(&path, &id, &kept::ModelLine { model, thinking, role: session.role().to_string() });
    }
}

/// The chat's model and thinking level from omp's state (`get_state`).
fn model_change(state: &Value) -> ChatChange {
    let model = ChatModel::of(&state["model"]).map(|model| json!(model).to_string()).unwrap_or_default();
    let thinking = state["thinkingLevel"].as_str().unwrap_or_default().to_owned();
    ChatChange::Model(model, thinking)
}

/// The live model's role and the roles (`get_role_models`); none from a server that predates them.
fn roles_change(roles: Option<Value>) -> ChatChange {
    let roles = roles.unwrap_or(Value::Null);
    let current = roles["current"].as_str().unwrap_or_default().to_owned();
    let list = roles.get("roles").cloned().unwrap_or(json!([]));
    ChatChange::Roles(current, list.to_string())
}

/// Plan mode as QML reads it; empty when it could not be read.
fn plan_change(plan: Option<Value>) -> ChatChange {
    ChatChange::Plan(plan.map(|plan| plan.to_string()).unwrap_or_default())
}

/// The plans put aside with Keep planning, by the call that put each up: the chat's file goes on holding it, and every new
/// link and every opening of the chat would show it again.
static SET_ASIDE: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Mutex::default);

/// A plan that waits for review, unless it was put aside here.
fn still_up(plan: Option<Value>) -> Option<Value> {
    plan.filter(|plan| !SET_ASIDE.lock().unwrap().contains(plan["call"].as_str().unwrap_or_default()))
}

/// The plan a finished tool's event puts up for review.
fn plan_of(event: &Value, args: &Value) -> Option<Value> {
    still_up(proposal_of(
        event["toolCallId"].as_str().unwrap_or_default(),
        event["toolName"].as_str().unwrap_or_default(),
        &event["result"]["details"],
        event["isError"] == true,
        args,
    ))
}

fn strip_widget_ansi(text: &str) -> String {
    let mut clean = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\x1b' && chars.peek() == Some(&'[') {
            chars.next();
            for end in chars.by_ref() {
                if ('@'..='~').contains(&end) { break; }
            }
        } else {
            clean.push(ch);
        }
    }
    clean
}

fn apply_widget_event(widgets: &mut Vec<Value>, event: &Value) {
    let key = event["widgetKey"].as_str().unwrap_or_default();
    widgets.retain(|widget| widget["key"].as_str() != Some(key));
    let Some(lines) = event["widgetLines"].as_array().filter(|lines| !lines.is_empty()) else { return };
    let lines: Vec<String> = lines.iter().filter_map(Value::as_str).map(strip_widget_ansi).collect();
    let mut widget = json!({
        "key": key,
        "lines": lines,
        "placement": event["widgetPlacement"].as_str().unwrap_or("aboveEditor"),
    });
    if let Some(host) = event["widgetHost"].as_str() {
        widget["host"] = json!(host);
    }
    widgets.push(widget);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rows_are_newest_first_with_running_marked() {
        let listed = json!({"sessions": [
            {"id": "a", "title": "old", "updatedAt": "2026-12-01T00:00:00Z", "turn": "idle", "sessionFile": "/a.jsonl"},
            {"id": "b", "title": "new", "updatedAt": "2026-12-03T00:00:00Z", "turn": "running", "sessionFile": "/b.jsonl"},
        ]});
        let rows: Value = serde_json::from_str(&chat_rows(&listed)).unwrap();
        assert_eq!(rows[0]["id"], "b");
        assert_eq!(rows[0]["running"], true);
        assert_eq!(rows[0]["sessionFile"], "/b.jsonl");
        assert_eq!(rows[1]["running"], false);
    }
}
