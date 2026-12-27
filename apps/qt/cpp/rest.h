// Qt's JavaScript clean-up waits until the person rests (`pace.cpp`, `restOf`).
#pragma once

class QQmlEngine;

/** Room for what is made until the next rest. Qt takes it back with each clean-up, so it is asked for with every part built. */
void make_room(QQmlEngine *engine);

/** Two thirds of that room are taken: a shorter rest will do, or Qt cleans up in the middle of what is done next. */
bool crowded(QQmlEngine *engine);
