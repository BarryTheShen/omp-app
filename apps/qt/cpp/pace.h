// The window's parts, made in parts and made cheaply (`src/pace.rs`).
#pragma once

#include <QtCore/QObject>
#include <QtQml/QQmlApplicationEngine>
#include <cstdint>

void build_for(QObject *item, std::int32_t ms);
std::int32_t room_for(QObject *item, std::int32_t ms);
void settle_sizes(QObject *item);
void keep_little();
void prepare_engine(QQmlApplicationEngine &engine);
