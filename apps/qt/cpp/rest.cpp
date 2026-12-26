#include "rest.h"

#include <QtQml/QQmlEngine>
#include <private/qv4engine_p.h>
#include <private/qv4mm_p.h>

namespace {
/**
 * How much may lie about before Qt cleans up of itself. Left to Qt that was 7 MB of texts, or as many objects again as
 * there were after the last time: it came in the middle of opening a chat or a thread, up to three times in a second, and
 * held the window each time (it runs whole, `main.rs`).
 */
constexpr std::size_t TEXTS = 64 * 1024 * 1024;
constexpr std::size_t OBJECTS = 64 * 1024 * 1024 / QV4::Chunk::SlotSize;
}

void make_room(QQmlEngine *engine)
{
    // Qt has no setting for either. These are members of its own, which another version may keep elsewhere: they are
    // touched only in the one the app was built with, and any other cleans up as Qt does.
    static const bool known = qstrcmp(qVersion(), QT_VERSION_STR) == 0;
    if (!known)
        return;
    QV4::MemoryManager &memory = *engine->handle()->memoryManager;
    memory.unmanagedHeapSizeGCLimit = qMax(memory.unmanagedHeapSizeGCLimit, TEXTS);
    // It cleans up once there are twice as many as this.
    memory.usedSlotsAfterLastFullSweep = qMax(memory.usedSlotsAfterLastFullSweep, OBJECTS / 2);
}
