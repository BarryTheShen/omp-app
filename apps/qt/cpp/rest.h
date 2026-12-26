// Qt's JavaScript clean-up waits until the person rests (`pace.cpp`, `restOf`).
#pragma once

class QQmlEngine;

/** Room for what is made until the next rest. Qt takes it back with each clean-up, so it is asked for with every part built. */
void make_room(QQmlEngine *engine);
