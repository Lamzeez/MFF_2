import React, { useEffect, useRef } from "react";
import { Animated, Platform, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { evaluateMerchantPassword } from "../../services/merchant-registration";

function AnimatedRulePhrase({
  met,
  text,
  pendingColor,
}: {
  met: boolean;
  text: string;
  pendingColor: string;
}) {
  const progress = useRef(new Animated.Value(met ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(progress, {
      toValue: met ? 1 : 0,
      duration: 240,
      useNativeDriver: false,
    }).start();
  }, [met, progress]);

  const color = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [pendingColor, "#059669"],
  });

  return (
    <Animated.Text style={{ color, fontWeight: met ? "600" : "500" }}>
      {text}
    </Animated.Text>
  );
}

/**
 * Shared live password requirements indicator with animated per-rule color
 * transitions and subtle spring pulse on progress.
 */
export function LivePasswordSentence({
  password,
  evaluation,
  showErrorState,
}: {
  password: string;
  evaluation: ReturnType<typeof evaluateMerchantPassword>;
  showErrorState: boolean;
}) {
  const pulseScale = useRef(new Animated.Value(1)).current;
  const prevMetCount = useRef(evaluation.metCount);

  useEffect(() => {
    const useNativeDriver = Platform.OS !== "web";
    if (evaluation.metCount > prevMetCount.current) {
      pulseScale.setValue(1);
      Animated.sequence([
        Animated.timing(pulseScale, {
          toValue: 1.025,
          duration: 120,
          useNativeDriver,
        }),
        Animated.spring(pulseScale, {
          toValue: 1,
          friction: 5,
          tension: 180,
          useNativeDriver,
        }),
      ]).start();
    }
    prevMetCount.current = evaluation.metCount;
  }, [evaluation.metCount, pulseScale]);

  if (password.length > 0 && !evaluation.noEdgeWhitespace) {
    return (
      <View className="flex-row items-center gap-1 mt-1.5 ml-0.5">
        <Ionicons name="alert-circle-outline" size={12} color="#DC2626" />
        <Text className="text-[11px] font-medium text-red-600 flex-1">
          Password cannot start or end with spaces.
        </Text>
      </View>
    );
  }

  const pendingColor = showErrorState
    ? "#DC2626"
    : password.length > 0
      ? "#EA5410"
      : "#6B7280";

  return (
    <Animated.View
      style={{ transform: [{ scale: pulseScale }] }}
      className="flex-row items-start gap-1 mt-1.5 ml-0.5"
    >
      {evaluation.isValid ? (
        <Ionicons
          name="checkmark-circle"
          size={13}
          color="#059669"
          style={{ marginTop: 1 }}
        />
      ) : showErrorState ? (
        <Ionicons
          name="alert-circle-outline"
          size={12}
          color="#DC2626"
          style={{ marginTop: 2 }}
        />
      ) : null}
      <Text className="text-[11px] leading-4 flex-1">
        <AnimatedRulePhrase
          met={evaluation.isValid}
          text="Password must be "
          pendingColor={pendingColor}
        />
        <AnimatedRulePhrase
          met={evaluation.minLength}
          text="12+ characters"
          pendingColor={pendingColor}
        />
        <AnimatedRulePhrase
          met={evaluation.isValid}
          text=" with "
          pendingColor={pendingColor}
        />
        <AnimatedRulePhrase
          met={evaluation.hasUppercase}
          text="uppercase"
          pendingColor={pendingColor}
        />
        <AnimatedRulePhrase
          met={evaluation.isValid}
          text=", "
          pendingColor={pendingColor}
        />
        <AnimatedRulePhrase
          met={evaluation.hasLowercase}
          text="lowercase"
          pendingColor={pendingColor}
        />
        <AnimatedRulePhrase
          met={evaluation.isValid}
          text=", and "
          pendingColor={pendingColor}
        />
        <AnimatedRulePhrase
          met={evaluation.hasNumber}
          text="a number."
          pendingColor={pendingColor}
        />
      </Text>
    </Animated.View>
  );
}
