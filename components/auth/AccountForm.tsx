import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { TermsModal } from "../ui/TermsModal";
import { EmailAlreadyRegisteredModal } from "../ui/EmailAlreadyRegisteredModal";
import { LivePasswordSentence } from "./LivePasswordSentence";
import { FieldValidationRow } from "./FieldValidationRow";
import { useSession } from "../../context/SessionContext";
import { AccountError, authMessage } from "../../services/auth";
import { evaluateMerchantPassword } from "../../services/merchant-registration";
import {
  filterPhoneInput,
  sanitizePhoneNumber,
} from "../../lib/phone";
import {
  type CustomerRegistrationFieldKey,
  filterCustomerEmailInput,
  filterCustomerNameInput,
  validateCustomerRegistrationFields,
} from "../../lib/customer-registration";

type Mode = "login" | "register" | "confirm" | "recover" | "recover-code" | "password";

interface AccountFormProps {
  initialMode?: "login" | "register";
  onSuccess?: () => void;
}

/**
 * World-class mobile authentication form adhering to international standards (Uber Eats / Foodpanda / Grab).
 * Supports password visibility toggling, Philippine phone auto-formatting, 12+ character live password validation,
 * a clean 6-digit OTP entry system with resend countdown timers, and Terms/Privacy disclosures.
 */
export function AccountForm({ initialMode = "login", onSuccess }: AccountFormProps) {
  const auth = useSession();
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [name, setName] = useState("");
  const [phoneDigits, setPhoneDigits] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [touchedPassword, setTouchedPassword] = useState(false);
  const [touchedFields, setTouchedFields] = useState<
    Partial<Record<CustomerRegistrationFieldKey, boolean>>
  >({});
  const [code, setCode] = useState("");
  const [countdown, setCountdown] = useState(60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [customerTermsAgreed, setCustomerTermsAgreed] = useState(false);
  const [showExistingAccountModal, setShowExistingAccountModal] = useState(false);
  const passwordEval = useMemo(() => evaluateMerchantPassword(password), [password]);
  const regErrors = useMemo(
    () =>
      validateCustomerRegistrationFields({
        name,
        phone: phoneDigits,
        email,
        password,
        confirmPassword,
      }),
    [name, phoneDigits, email, password, confirmPassword]
  );
  const isRegistrationValid = Object.keys(regErrors).length === 0;
  const canSubmitRegister = isRegistrationValid && customerTermsAgreed;

  const pending = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (auth.recovering) setMode("password");
  }, [auth.recovering]);

  // Resend countdown timer for OTP screens
  useEffect(() => {
    if (mode !== "confirm" && mode !== "recover-code") return;
    if (countdown <= 0) return;
    const timer = setInterval(() => {
      setCountdown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [mode, countdown]);

  const run = async (action: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (failure: any) {
      const rawMsg = typeof failure === "object" && failure !== null && "message" in failure && typeof failure.message === "string" ? failure.message.toLowerCase() : "";
      if (rawMsg.includes("already registered") || rawMsg.includes("already been registered")) {
        if (mounted.current) {
          setShowExistingAccountModal(true);
        }
        return;
      }
      if (mounted.current) setError(authMessage(failure));
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(false);
        setPassword("");
        setConfirmPassword("");
      }
    }
  };

  const changeMode = (next: Mode) => {
    setMode(next);
    setPassword("");
    setConfirmPassword("");
    setTouchedPassword(false);
    setTouchedFields({});
    setCode("");
    setError(null);
    setNotice(null);
    if (next === "confirm" || next === "recover-code") {
      setCountdown(60);
    }
  };

  const submit = () =>
    run(async () => {
      switch (mode) {
        case "login":
          await auth.signIn(email, password);
          if (onSuccess) {
            onSuccess();
          }
          break;
        case "register": {
          setTouchedPassword(true);
          setTouchedFields({
            name: true,
            phone: true,
            email: true,
            password: true,
            confirmPassword: true,
          });
          const firstFieldError =
            regErrors.name ||
            regErrors.phone ||
            regErrors.email ||
            regErrors.password ||
            regErrors.confirmPassword;
          if (firstFieldError) {
            throw new AccountError(firstFieldError);
          }
          if (!customerTermsAgreed) {
            throw new AccountError(
              "Please read and agree to the Privacy Policy and Terms & Conditions."
            );
          }
          const cleanName = name.replace(/\s+/g, " ").trim();
          const cleanPhone = sanitizePhoneNumber(phoneDigits);
          const cleanEmail = email.trim().toLowerCase();
          const signUpResult = await auth.signUp(cleanName, cleanEmail, password, cleanPhone);
          if (signUpResult?.isExistingUser) {
            setShowExistingAccountModal(true);
            return;
          }
          setMode("confirm");
          setCountdown(60);
          setNotice("A 6-digit verification code has been sent to your email. Enter it below to activate your account.");
          break;
        }
        case "confirm":
          await auth.verifyCode(email, code, "signup");
          setCode("");
          break;
        case "recover":
          await auth.requestRecovery(email);
          setMode("recover-code");
          setCountdown(60);
          setNotice("If an account exists for this email, you’ll receive a 6-digit reset code.");
          break;
        case "recover-code":
          await auth.verifyCode(email, code, "recovery");
          setCode("");
          setMode("password");
          break;
        case "password":
          await auth.updatePassword(password);
          setMode("login");
          setNotice("Your password has been successfully updated. Please sign in with your new password.");
          break;
      }
    });

  const handleResend = () =>
    run(async () => {
      if (mode === "confirm") {
        await auth.resendConfirmation(email);
        setNotice("A new 6-digit verification code has been sent to your inbox.");
      } else {
        await auth.requestRecovery(email);
        setNotice("A new reset code has been sent to your email.");
      }
      setCountdown(60);
    });


  return (
    <View className="w-full">
      {/* SCREEN HEADERS */}
      {mode === "login" && (
        <View className="mb-6">
          <Text className="text-2xl font-black text-gray-900 tracking-tight">Sign In</Text>
          <Text className="text-xs text-gray-500 mt-1">
            Welcome back! Enter your details to access your account.
          </Text>
        </View>
      )}

      {mode === "register" && (
        <View className="mb-6">
          <Text className="text-2xl font-black text-gray-900 tracking-tight">Create an Account</Text>
          <Text className="text-xs text-gray-500 mt-1">
            Join Mati City's food discovery & ordering community.
          </Text>
        </View>
      )}

      {mode === "confirm" && (
        <View className="items-center mb-6">
          <View className="w-14 h-14 rounded-2xl bg-orange-100 items-center justify-center mb-3">
            <Ionicons name="mail-unread-outline" size={28} color="#EA5410" />
          </View>
          <Text className="text-xl font-black text-gray-900 text-center">Verify Your Email</Text>
          <Text className="text-xs text-gray-500 text-center mt-1 px-4">
            We sent a 6-digit confirmation code to
          </Text>
          <View className="flex-row items-center mt-1">
            <Text className="text-xs font-bold text-gray-800">{email || "your email"}</Text>
            <Pressable onPress={() => changeMode("register")} className="ml-2">
              <Text className="text-xs font-bold text-[#EA5410]">Change</Text>
            </Pressable>
          </View>
        </View>
      )}

      {mode === "recover" && (
        <View className="mb-5">
          <Text className="text-xl font-black text-gray-900">Reset Password</Text>
          <Text className="text-xs text-gray-500 mt-1">
            Enter your email address and we'll send you a 6-digit verification code.
          </Text>
        </View>
      )}

      {mode === "recover-code" && (
        <View className="items-center mb-6">
          <View className="w-14 h-14 rounded-2xl bg-orange-100 items-center justify-center mb-3">
            <Ionicons name="key-outline" size={28} color="#EA5410" />
          </View>
          <Text className="text-xl font-black text-gray-900 text-center">Enter Reset Code</Text>
          <Text className="text-xs text-gray-500 text-center mt-1">
            Enter the 6-digit reset code sent to <Text className="font-bold text-gray-800">{email}</Text>
          </Text>
        </View>
      )}

      {mode === "password" && (
        <View className="mb-5">
          <Text className="text-xl font-black text-gray-900">Set New Password</Text>
          <Text className="text-xs text-gray-500 mt-1">
            Please choose a secure password with at least 12 characters.
          </Text>
        </View>
      )}

      {/* FULL NAME (Registration) */}
      {mode === "register" && (
        <View className="mb-3.5">
          <Text className="text-xs font-bold text-gray-700 mb-1.5">Full Name *</Text>
          <View className="relative flex-row items-center">
            <View className="absolute left-3.5 z-10">
              <Ionicons name="person-outline" size={18} color="#9ca3af" />
            </View>
            <TextInput
              accessibilityLabel="Full Name"
              placeholder="e.g. Maria Santos"
              placeholderTextColor="#9ca3af"
              value={name}
              onChangeText={(text) => setName(filterCustomerNameInput(text))}
              onBlur={() => setTouchedFields((prev) => ({ ...prev, name: true }))}
              editable={!busy}
              autoCapitalize="words"
              autoCorrect={false}
              maxLength={100}
              className={`flex-1 bg-gray-50 border rounded-xl pl-10 pr-3.5 py-3 text-sm text-gray-900 font-medium ${
                (touchedFields.name || name.length > 0) && regErrors.name
                  ? "border-red-300"
                  : name.trim().length > 0 && !regErrors.name
                  ? "border-emerald-300"
                  : "border-gray-200"
              }`}
            />
          </View>
          <FieldValidationRow
            error={regErrors.name}
            validMessage="Valid full name."
            showError={Boolean((touchedFields.name || name.length > 0) && regErrors.name)}
            showValid={Boolean(name.trim().length > 0 && !regErrors.name)}
          />
        </View>
      )}

      {/* PHILIPPINE CONTACT PHONE (Registration - Required) */}
      {mode === "register" && (
        <View className="mb-3.5">
          <Text className="text-xs font-bold text-gray-700 mb-1.5">Mobile Number *</Text>
          <View className="relative flex-row items-center">
            <View className="absolute left-3.5 z-10">
              <Ionicons name="call-outline" size={18} color="#9ca3af" />
            </View>
            <TextInput
              accessibilityLabel="Contact phone number"
              placeholder="09XX XXX XXXX"
              placeholderTextColor="#9ca3af"
              value={phoneDigits}
              onChangeText={(text) => setPhoneDigits(filterPhoneInput(text))}
              onBlur={() => setTouchedFields((prev) => ({ ...prev, phone: true }))}
              editable={!busy}
              keyboardType="phone-pad"
              inputMode="numeric"
              maxLength={13}
              className={`flex-1 bg-gray-50 border rounded-xl pl-10 pr-3.5 py-3 text-sm text-gray-900 font-medium ${
                (touchedFields.phone || phoneDigits.length > 0) && regErrors.phone
                  ? "border-red-300"
                  : phoneDigits.length > 0 && !regErrors.phone
                  ? "border-emerald-300"
                  : "border-gray-200"
              }`}
            />
          </View>
          <FieldValidationRow
            error={regErrors.phone}
            validMessage="Valid Philippine mobile number."
            showError={Boolean((touchedFields.phone || phoneDigits.length > 0) && regErrors.phone)}
            showValid={Boolean(phoneDigits.length > 0 && !regErrors.phone)}
          />
        </View>
      )}

      {/* EMAIL ADDRESS */}
      {mode !== "password" && (
        <View className="mb-3.5">
          <Text className="text-xs font-bold text-gray-700 mb-1.5">
            {mode === "register" ? "Email Address *" : "Email Address"}
          </Text>
          <View className="relative flex-row items-center">
            <View className="absolute left-3.5 z-10">
              <Ionicons name="mail-outline" size={18} color="#9ca3af" />
            </View>
            <TextInput
              accessibilityLabel="Email address"
              placeholder={mode === "register" ? "name@gmail.com" : "name@example.com"}
              placeholderTextColor="#9ca3af"
              value={email}
              onChangeText={(text) => setEmail(filterCustomerEmailInput(text))}
              onBlur={() =>
                mode === "register" &&
                setTouchedFields((prev) => ({ ...prev, email: true }))
              }
              editable={!busy && mode !== "confirm" && mode !== "recover-code"}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              className={`flex-1 bg-gray-50 border rounded-xl pl-10 pr-3.5 py-3 text-sm text-gray-900 font-medium ${
                mode === "confirm" || mode === "recover-code"
                  ? "border-gray-200 opacity-60 bg-gray-100"
                  : mode === "register" && (touchedFields.email || email.length > 0) && regErrors.email
                  ? "border-red-300"
                  : mode === "register" && email.length > 0 && !regErrors.email
                  ? "border-emerald-300"
                  : "border-gray-200"
              }`}
            />
          </View>
          {mode === "register" && (
            <FieldValidationRow
              error={regErrors.email}
              validMessage="Valid email address."
              showError={Boolean((touchedFields.email || email.length > 0) && regErrors.email)}
              showValid={Boolean(email.length > 0 && !regErrors.email)}
            />
          )}
        </View>
      )}

      {/* PASSWORD FIELD (Login, Register, Password reset) */}
      {(mode === "login" || mode === "register" || mode === "password") && (
        <View className="mb-3.5">
          <View className="flex-row items-center justify-between mb-1.5">
            <Text className="text-xs font-bold text-gray-700">
              {mode === "register" || mode === "password" ? "Password *" : "Password"}
            </Text>
            {mode === "login" && (
              <Pressable disabled={busy} onPress={() => changeMode("recover")}>
                <Text className="text-xs font-bold text-[#EA5410]">Forgot?</Text>
              </Pressable>
            )}
          </View>
          <View className="relative flex-row items-center">
            <View className="absolute left-3.5 z-10">
              <Ionicons name="lock-closed-outline" size={18} color="#9ca3af" />
            </View>
            <TextInput
              accessibilityLabel="Password"
              placeholder={mode === "login" ? "Enter your password" : "At least 12 characters"}
              placeholderTextColor="#9ca3af"
              value={password}
              onChangeText={setPassword}
              onBlur={() => setTouchedPassword(true)}
              editable={!busy}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry={!showPassword}
              className={`flex-1 bg-gray-50 border rounded-xl pl-10 pr-11 py-3 text-sm text-gray-900 font-medium ${
                (mode === "register" || mode === "password") && touchedPassword && !passwordEval.isValid
                  ? "border-red-300"
                  : mode === "register" && passwordEval.isValid
                  ? "border-emerald-300"
                  : "border-gray-200"
              }`}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={showPassword ? "Hide password" : "Show password"}
              onPress={() => setShowPassword(!showPassword)}
              hitSlop={10}
              className="absolute right-3.5 z-10"
            >
              <Ionicons
                name={showPassword ? "eye-off-outline" : "eye-outline"}
                size={20}
                color="#6b7280"
              />
            </Pressable>
          </View>

          {/* LIVE PASSWORD CHECKER (For register & password change) */}
          {(mode === "register" || mode === "password") && (
            <LivePasswordSentence
              password={password}
              evaluation={passwordEval}
              showErrorState={touchedPassword && !passwordEval.isValid}
            />
          )}
        </View>
      )}

      {/* CONFIRM PASSWORD FIELD (Registration) */}
      {mode === "register" && (
        <View className="mb-3.5">
          <Text className="text-xs font-bold text-gray-700 mb-1.5">Confirm Password *</Text>
          <View className="relative flex-row items-center">
            <View className="absolute left-3.5 z-10">
              <Ionicons name="lock-closed-outline" size={18} color="#9ca3af" />
            </View>
            <TextInput
              accessibilityLabel="Confirm Password"
              placeholder="Re-enter your password"
              placeholderTextColor="#9ca3af"
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              onBlur={() =>
                setTouchedFields((prev) => ({ ...prev, confirmPassword: true }))
              }
              editable={!busy}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry={!showConfirmPassword}
              className={`flex-1 bg-gray-50 border rounded-xl pl-10 pr-11 py-3 text-sm text-gray-900 font-medium ${
                (touchedFields.confirmPassword || confirmPassword.length > 0) &&
                regErrors.confirmPassword
                  ? "border-red-300"
                  : confirmPassword.length > 0 &&
                    !regErrors.confirmPassword &&
                    passwordEval.isValid
                  ? "border-emerald-300"
                  : "border-gray-200"
              }`}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
              onPress={() => setShowConfirmPassword(!showConfirmPassword)}
              hitSlop={10}
              className="absolute right-3.5 z-10"
            >
              <Ionicons
                name={showConfirmPassword ? "eye-off-outline" : "eye-outline"}
                size={20}
                color="#6b7280"
              />
            </Pressable>
          </View>
          <FieldValidationRow
            error={
              confirmPassword.length > 0 && confirmPassword !== password
                ? "Passwords do not match."
                : regErrors.confirmPassword
            }
            validMessage="Passwords match."
            showError={Boolean(
              (touchedFields.confirmPassword || confirmPassword.length > 0) &&
                regErrors.confirmPassword
            )}
            showValid={Boolean(
              confirmPassword.length > 0 &&
                !regErrors.confirmPassword &&
                passwordEval.isValid
            )}
          />
        </View>
      )}

      {/* 6-DIGIT OTP INPUT BOXES (For confirm & recover-code) */}
      {(mode === "confirm" || mode === "recover-code") && (
        <View className="mb-4">
          <Text className="text-xs font-bold text-gray-700 mb-2 text-center">
            Enter 6-Digit Code
          </Text>
          <View className="relative">
            <View className="flex-row justify-center gap-1.5 sm:gap-2 mb-2">
              {[0, 1, 2, 3, 4, 5].map((index) => {
                const digit = code[index] || "";
                const isCurrent = code.length === index;
                return (
                  <View
                    key={index}
                    className={`flex-1 max-w-[48px] h-14 rounded-2xl border-2 items-center justify-center bg-gray-50 ${
                      isCurrent
                        ? "border-[#EA5410] bg-white shadow-2xs"
                        : digit
                        ? "border-gray-400 bg-white"
                        : "border-gray-200"
                    }`}
                  >
                    <Text className="text-2xl font-black text-gray-900">{digit}</Text>
                  </View>
                );
              })}
            </View>
            <TextInput
              accessibilityLabel="6-Digit Verification Code"
              value={code}
              onChangeText={(text) => setCode(text.replace(/\D/g, "").slice(0, 6))}
              keyboardType="number-pad"
              maxLength={6}
              autoFocus={true}
              editable={!busy}
              className="absolute inset-0 opacity-0 text-transparent"
            />
          </View>
        </View>
      )}

      {/* ERROR MESSAGE DISPLAY */}
      {!!(error || auth.error) && (
        <View className="flex-row items-center bg-red-50 border border-red-200 rounded-xl p-3 mb-4">
          <Ionicons name="alert-circle-outline" size={18} color="#b91c1c" />
          <Text accessibilityRole="alert" className="text-xs font-semibold text-red-700 ml-2 flex-1">
            {error || auth.error}
          </Text>
        </View>
      )}

      {/* SUCCESS / INFORMATIONAL NOTICE */}
      {!!notice && (
        <View className="flex-row items-center bg-emerald-50 border border-emerald-200 rounded-xl p-3 mb-4">
          <Ionicons name="checkmark-circle-outline" size={18} color="#047857" />
          <Text accessibilityLiveRegion="polite" className="text-xs font-semibold text-emerald-800 ml-2 flex-1">
            {notice}
          </Text>
        </View>
      )}

      {/* Checkbox Agreement (Required for registration) */}
      {mode === "register" && (
        <View className="bg-white border border-gray-200/90 rounded-2xl px-4 py-3.5 mb-4 shadow-2xs">
          <View className="flex-row items-start gap-3">
            <Pressable
              onPress={() => setCustomerTermsAgreed(!customerTermsAgreed)}
              className="mt-0.5 shrink-0 cursor-pointer"
              accessibilityRole="checkbox"
              accessibilityState={{ checked: customerTermsAgreed }}
            >
              <Ionicons
                name={customerTermsAgreed ? "checkbox" : "square-outline"}
                size={20}
                color={customerTermsAgreed ? "#EA5410" : "#6B7280"}
              />
            </Pressable>
            <Text className="flex-1 text-xs sm:text-[13px] text-gray-800 text-left leading-5">
              <Text
                onPress={() => setCustomerTermsAgreed(!customerTermsAgreed)}
                className="cursor-pointer"
              >
                I have read and agree to the{" "}
              </Text>
              <Text
                onPress={() => setShowTermsModal(true)}
                className="font-bold text-blue-600 hover:text-blue-700 hover:underline cursor-pointer"
              >
                Privacy Policy
              </Text>
              <Text
                onPress={() => setCustomerTermsAgreed(!customerTermsAgreed)}
                className="cursor-pointer"
              >
                {" "}and{" "}
              </Text>
              <Text
                onPress={() => setShowTermsModal(true)}
                className="font-bold text-blue-600 hover:text-blue-700 hover:underline cursor-pointer"
              >
                Terms & Conditions
              </Text>
              <Text
                onPress={() => setCustomerTermsAgreed(!customerTermsAgreed)}
                className="cursor-pointer"
              >
                .
              </Text>
            </Text>
          </View>
        </View>
      )}

      {/* PRIMARY SUBMIT ACTION BUTTON */}
      <Pressable
        accessibilityRole="button"
        disabled={
          busy ||
          auth.status === "loading" ||
          (mode === "register" && !canSubmitRegister)
        }
        onPress={submit}
        className={`w-full py-4 rounded-2xl items-center shadow-sm mb-4 transition-colors ${
          mode === "register" && !canSubmitRegister
            ? "bg-gray-300 cursor-not-allowed"
            : "bg-[#EA5410] active:opacity-90 cursor-pointer"
        }`}
        style={{
          opacity:
            busy || auth.status === "loading"
              ? 0.6
              : mode === "register" && !canSubmitRegister
              ? 0.6
              : 1,
        }}
      >
        {busy || auth.status === "loading" ? (
          <ActivityIndicator color="white" />
        ) : (
          <Text className="text-white font-black text-sm tracking-wide">
            {mode === "login" && "Sign In"}
            {mode === "register" && "Create Account"}
            {mode === "confirm" && "Verify Code & Continue"}
            {mode === "recover" && "Send 6-Digit Code"}
            {mode === "recover-code" && "Verify & Proceed"}
            {mode === "password" && "Save New Password"}
          </Text>
        )}
      </Pressable>

      {/* TERMS OF SERVICE & PRIVACY POLICY DISCLOSURE FOR LOGIN */}
      {mode === "login" && (
        <View className="px-3 mb-4">
          <Text className="text-[11px] text-gray-500 text-center leading-relaxed">
            By signing in, you agree to our{" "}
            <Text
              onPress={() => setShowTermsModal(true)}
              className="text-[#EA5410] font-bold underline cursor-pointer"
            >
              Terms of Service
            </Text>{" "}
            and acknowledge our{" "}
            <Text
              onPress={() => setShowTermsModal(true)}
              className="text-[#EA5410] font-bold underline cursor-pointer"
            >
              Privacy Policy
            </Text>.
          </Text>
        </View>
      )}

      {/* OTP RESEND BUTTON WITH COOLDOWN TIMER */}
      {(mode === "confirm" || mode === "recover-code") && (
        <View className="items-center py-2">
          {countdown > 0 ? (
            <Text className="text-xs text-gray-400 font-medium">
              Resend code in <Text className="font-bold text-gray-600">{countdown}s</Text>
            </Text>
          ) : (
            <Pressable disabled={busy} onPress={handleResend} className="py-2">
              <Text className="text-xs font-bold text-[#EA5410]">
                Didn't get the code? Resend Code
              </Text>
            </Pressable>
          )}
        </View>
      )}

      {/* RETRY SESSION (When auth status has network failure) */}
      {auth.status === "error" && (
        <Pressable disabled={busy} onPress={() => run(auth.retrySession)} className="py-2 items-center">
          <Text className="text-xs font-bold text-[#EA5410]">Retry connection</Text>
        </Pressable>
      )}

      {/* SWITCH BETWEEN LOGIN AND REGISTER */}
      {mode === "login" && (
        <View className="items-center mt-2">
          <Pressable
            disabled={busy}
            onPress={() => changeMode("register")}
            className="py-2"
          >
            <Text className="text-xs text-gray-600">
              New to Mati FoodFinder? <Text className="font-bold text-[#EA5410]">Create an account</Text>
            </Text>
          </Pressable>

          <Pressable
            disabled={busy}
            onPress={() => changeMode("confirm")}
            className="py-2"
          >
            <Text className="text-xs font-medium text-gray-500">
              Have an unverified email? <Text className="text-[#EA5410] font-semibold">Enter 6-digit code</Text>
            </Text>
          </Pressable>
        </View>
      )}

      {mode === "register" && (
        <View className="items-center mt-2">
          <Pressable
            disabled={busy}
            hitSlop={8}
            onPress={() => router.replace("/(mobile)/auth/customer-login")}
            className="py-2"
          >
            <Text className="text-xs text-gray-600">
              Already have an account? <Text className="font-bold text-[#EA5410]">Sign in</Text>
            </Text>
          </Pressable>
        </View>
      )}

      {(mode === "recover" || mode === "confirm" || mode === "recover-code") && (
        <Pressable
          disabled={busy}
          hitSlop={8}
          onPress={() => router.replace("/(mobile)/auth/customer-login")}
          className="py-3 items-center flex-row justify-center mt-2"
        >
          <Ionicons name="arrow-back" size={14} color="#374151" className="mr-1" />
          <Text className="text-xs font-bold text-gray-700 ml-1">Back to Sign In</Text>
        </Pressable>
      )}

      {auth.recovering && (
        <Pressable
          disabled={busy}
          onPress={() =>
            run(async () => {
              await auth.logoutToGuest();
              changeMode("login");
            })
          }
          className="py-3 items-center"
        >
          <Text className="text-xs font-bold text-gray-500">Cancel and sign out</Text>
        </Pressable>
      )}

      {/* Customer Terms Modal */}
      <TermsModal
        visible={showTermsModal}
        role="customer"
        showAcceptButton={false}
        closeButtonLabel="I Understand"
        onClose={() => setShowTermsModal(false)}
      />

      {/* Email Already Registered Pop-Up Modal */}
      <EmailAlreadyRegisteredModal
        visible={showExistingAccountModal}
        email={email.trim()}
        onSignIn={() => {
          setShowExistingAccountModal(false);
          changeMode("login");
        }}
        onCancel={() => setShowExistingAccountModal(false)}
      />
    </View>
  );
}
