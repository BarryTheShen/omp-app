// The app's own log (`src/applog.rs`): every message Qt and QML give, kept in a file as well as shown on stderr.
#pragma once

#include "rust/cxx.h"

#include <QtCore/QString>
#include <QtCore/QtGlobal>

void install_app_log(rust::Str path);

// Probe lines in the same log (`omp.probe`): clicks, key chords, window focus; after the QGuiApplication exists. The
// recording (`omp_core::recorder`) hears of them too: `step` what the person did, `moment` a slow one (its kind, its fields
// as a JSON object, how many ms ago it began), `used` how long the app was used.
// `settleFiles` waits for the app's own files to be on the disk, before a signal ends it.
void install_probes(rust::Fn<void(rust::Str)> step, rust::Fn<void(rust::Str, rust::Str, double)> moment,
                    rust::Fn<void(double)> used, rust::Fn<void()> settleFiles);

// Waits until every line said so far is in the file, for a second at most: before the app ends.
void settle_app_log();

// One probe line from the Rust side (`omp_core::probe`): its kind and its fields as a JSON object.
void log_probe(rust::Str kind, rust::Str fields);

// Marks what the app is doing now (a chat's rows applied, a thread's entries), named in the next `stall` line; on the
// window's thread.
void note_activity(rust::Str kind);

// Something went `px` pixels by itself under the person's eyes: a probe line and a moment for the server, at most ten a
// minute, and none within a second of their own press.
void note_jump(rust::Str name, double px, rust::Str screen);

// Something does not fit on the screen (`misfits.cpp`): a probe line and a moment for the server.
void note_misfit(const QString &name, int px);

// How long ago the person last did anything in the app, in ms.
qint64 sinceInput();

// The windows' icon (X11's window switcher): the installed `omp-desktop` theme icon; after the QGuiApplication exists.
void use_app_icon();

// Qt's web view (a reply's widgets) set up; before the QGuiApplication is made.
void init_web_engine();
